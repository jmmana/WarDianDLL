"""Hardened UBL 2.1 XML parser, structure validator, tax breakdown, and payment/ref extraction."""

from __future__ import annotations

import re
from decimal import Decimal
from typing import Literal

from lxml import etree  # type: ignore[import-untyped]
from pydantic import BaseModel, ConfigDict, Field

from ..core import (
    DianCustomer,
    DianDocument,
    DianDocumentType,
    DianEnvironment,
    DianError,
    DianErrorCode,
    DianLineItem,
    DianPayment,
    DianSupplier,
    DianTaxEntry,
    DianTotals,
    DianValidation,
    quantize_money,
)
from ..nit import calculate_verification_digit

INVOICE_NS = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
CREDIT_NOTE_NS = "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"
DEBIT_NOTE_NS = "urn:oasis:names:specification:ubl:schema:xsd:DebitNote-2"
ATTACHED_DOC_NS = "urn:oasis:names:specification:ubl:schema:xsd:AttachedDocument-2"
APP_RESPONSE_NS = "urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2"
CBC_NS = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
CAC_NS = "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"

DEFAULT_MAX_BYTES = 10 * 1024 * 1024
DEFAULT_MAX_DEPTH = 64
_DTD_RE = re.compile(r"<!\s*(DOCTYPE|ENTITY)\b", re.IGNORECASE)


class XmlStructureValidationResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    is_valid: bool
    document_type: DianDocumentType | None = None
    error_code: DianErrorCode | None = None
    error_message: str | None = None


class TaxBreakdown(BaseModel):
    model_config = ConfigDict(frozen=True)

    document_taxes: list[DianTaxEntry] = Field(default_factory=list)
    line_taxes: list[DianTaxEntry] = Field(default_factory=list)
    withholdings: list[DianTaxEntry] = Field(default_factory=list)
    total_taxes_amount: Decimal = Decimal("0.00")
    total_withholdings_amount: Decimal = Decimal("0.00")
    reconciled: bool = True
    warnings: list[str] = Field(default_factory=list)


class DocumentReferenceItem(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str
    uuid: str | None = None
    issue_date: str | None = None


class PaymentAndRefs(BaseModel):
    model_config = ConfigDict(frozen=True)

    payment_type: Literal["contado", "credito"] | None = None
    payment_means_id: str | None = None
    payment_means_code: str | None = None
    payment_due_date: str | None = None
    billing_references: list[DocumentReferenceItem] = Field(default_factory=list)
    order_references: list[DocumentReferenceItem] = Field(default_factory=list)
    despatch_references: list[DocumentReferenceItem] = Field(default_factory=list)


def _check_depth(el: etree._Element, max_depth: int, depth: int = 1) -> None:
    if depth > max_depth:
        raise DianError("invalid_xml", f"XML depth exceeds maximum of {max_depth}.")
    for child in el:
        _check_depth(child, max_depth, depth + 1)


def parse_xml_hardened(
    xml_content: str,
    max_input_bytes: int = DEFAULT_MAX_BYTES,
    max_depth: int = DEFAULT_MAX_DEPTH,
) -> etree._Element:
    if not isinstance(xml_content, str) or not xml_content.strip():
        raise DianError("invalid_xml", "XML content must be non-empty.")
    raw = xml_content.encode("utf-8")
    if len(raw) > max_input_bytes:
        raise DianError("invalid_xml", "XML exceeds maxInputBytes.")
    if _DTD_RE.search(xml_content):
        raise DianError("invalid_xml", "Prohibited DTD or ENTITY declaration detected.")

    parser = etree.XMLParser(
        resolve_entities=False,
        no_network=True,
        huge_tree=False,
        dtd_validation=False,
        load_dtd=False,
    )
    try:
        root = etree.fromstring(raw, parser=parser)
    except etree.XMLSyntaxError as exc:
        raise DianError("invalid_xml", str(exc)) from exc
    _check_depth(root, max_depth)
    return root


def _qname(ns: str, local: str) -> str:
    return f"{{{ns}}}{local}"


def _text(node: etree._Element | None, ns: str, local: str) -> str | None:
    if node is None:
        return None
    child = node.find(_qname(ns, local))
    if child is None or child.text is None:
        return None
    val = child.text.strip()
    return val if val else None


def _detect_type(root: etree._Element) -> DianDocumentType | None:
    tag = root.tag
    if tag == _qname(INVOICE_NS, "Invoice"):
        return "Invoice"
    if tag == _qname(CREDIT_NOTE_NS, "CreditNote"):
        return "CreditNote"
    if tag == _qname(DEBIT_NOTE_NS, "DebitNote"):
        return "DebitNote"
    return None


def _unwrap_attached(root: etree._Element) -> tuple[etree._Element, bool, DianValidation | None]:
    if root.tag != _qname(ATTACHED_DOC_NS, "AttachedDocument"):
        return root, False, None

    desc = root.find(
        f"{_qname(CAC_NS, 'Attachment')}/{_qname(CAC_NS, 'ExternalReference')}/{_qname(CBC_NS, 'Description')}"
    )
    if desc is None or not (desc.text or "").strip():
        raise DianError("missing_required_node", "AttachedDocument is missing inner XML payload.")
    inner = parse_xml_hardened(desc.text or "")

    validation: DianValidation | None = None
    resp_desc = root.find(
        f"{_qname(CAC_NS, 'ParentDocumentLineReference')}/{_qname(CAC_NS, 'DocumentReference')}/"
        f"{_qname(CAC_NS, 'Attachment')}/{_qname(CAC_NS, 'ExternalReference')}/{_qname(CBC_NS, 'Description')}"
    )
    if resp_desc is not None and (resp_desc.text or "").strip():
        resp_root = parse_xml_hardened(resp_desc.text or "")
        if resp_root.tag == _qname(APP_RESPONSE_NS, "ApplicationResponse"):
            resp_el = resp_root.find(f"{_qname(CAC_NS, 'DocumentResponse')}/{_qname(CAC_NS, 'Response')}")
            code = _text(resp_el, CBC_NS, "ResponseCode")
            status_desc = _text(resp_el, CBC_NS, "Description")
            r_date = _text(resp_root, CBC_NS, "IssueDate")
            r_time = _text(resp_root, CBC_NS, "IssueTime")
            validation = DianValidation(
                validated=code == "02",
                response_code=code,
                status_description=status_desc,
                validation_date=f"{r_date}T{r_time}" if r_date and r_time else r_date,
            )

    return inner, True, validation


def validate_xml_structure(xml_content: str) -> XmlStructureValidationResult:
    try:
        root = parse_xml_hardened(xml_content)
    except DianError as exc:
        return XmlStructureValidationResult(is_valid=False, error_code=exc.code, error_message=str(exc))

    is_attached = root.tag == _qname(ATTACHED_DOC_NS, "AttachedDocument")
    if not is_attached and _detect_type(root) is None:
        return XmlStructureValidationResult(
            is_valid=False,
            error_code="unsupported_document_type",
            error_message="Unsupported UBL root element.",
        )

    try:
        inner, _, _ = _unwrap_attached(root)
    except DianError as exc:
        return XmlStructureValidationResult(is_valid=False, error_code=exc.code, error_message=str(exc))

    doc_type = _detect_type(inner)
    if doc_type is None:
        return XmlStructureValidationResult(
            is_valid=False,
            error_code="unsupported_document_type",
            error_message="Unsupported inner UBL document type.",
        )

    uuid = _text(inner, CBC_NS, "UUID")
    supplier = inner.find(_qname(CAC_NS, "AccountingSupplierParty"))
    customer = inner.find(_qname(CAC_NS, "AccountingCustomerParty"))
    monetary = inner.find(_qname(CAC_NS, "LegalMonetaryTotal"))
    if monetary is None:
        monetary = inner.find(_qname(CAC_NS, "RequestedMonetaryTotal"))
    line_tag = "InvoiceLine" if doc_type == "Invoice" else "CreditNoteLine" if doc_type == "CreditNote" else "DebitNoteLine"
    has_lines = inner.find(_qname(CAC_NS, line_tag)) is not None

    if not uuid or supplier is None or customer is None or monetary is None or not has_lines:
        return XmlStructureValidationResult(
            is_valid=False,
            document_type=doc_type,
            error_code="missing_required_node",
            error_message="Missing required UBL nodes.",
        )

    return XmlStructureValidationResult(is_valid=True, document_type=doc_type)


def _parse_taxes(parent: etree._Element, container_tag: str) -> list[DianTaxEntry]:
    entries: list[DianTaxEntry] = []
    for tt in parent.findall(_qname(CAC_NS, container_tag)):
        for sub in tt.findall(_qname(CAC_NS, "TaxSubtotal")):
            cat = sub.find(_qname(CAC_NS, "TaxCategory"))
            scheme = cat.find(_qname(CAC_NS, "TaxScheme")) if cat is not None else None
            entries.append(
                DianTaxEntry(
                    code=_text(scheme, CBC_NS, "ID") or "ZZ",
                    name=_text(scheme, CBC_NS, "Name"),
                    taxable_amount=quantize_money(_text(sub, CBC_NS, "TaxableAmount") or "0.00"),
                    percent=quantize_money(_text(cat, CBC_NS, "Percent") or "0.00"),
                    tax_amount=quantize_money(_text(sub, CBC_NS, "TaxAmount") or "0.00"),
                )
            )
    return entries


def parse_dian_xml(xml_content: str) -> DianDocument:
    root = parse_xml_hardened(xml_content)
    is_attached_top = root.tag == _qname(ATTACHED_DOC_NS, "AttachedDocument")
    if not is_attached_top and _detect_type(root) is None:
        raise DianError("unsupported_document_type", "Unsupported UBL root element.")

    inner, is_attached, validation = _unwrap_attached(root)
    doc_type = _detect_type(inner)
    if doc_type is None:
        raise DianError("unsupported_document_type", "Unsupported UBL document type.")

    number = _text(inner, CBC_NS, "ID")
    uuid = _text(inner, CBC_NS, "UUID")
    supplier_el = inner.find(_qname(CAC_NS, "AccountingSupplierParty"))
    customer_el = inner.find(_qname(CAC_NS, "AccountingCustomerParty"))
    monetary = inner.find(_qname(CAC_NS, "LegalMonetaryTotal"))
    if monetary is None:
        monetary = inner.find(_qname(CAC_NS, "RequestedMonetaryTotal"))

    line_tag = "InvoiceLine" if doc_type == "Invoice" else "CreditNoteLine" if doc_type == "CreditNote" else "DebitNoteLine"
    qty_tag = "InvoicedQuantity" if doc_type == "Invoice" else "CreditedQuantity" if doc_type == "CreditNote" else "DebitedQuantity"

    items: list[DianLineItem] = []
    for line in inner.findall(_qname(CAC_NS, line_tag)):
        id_raw = _text(line, CBC_NS, "ID")
        qty_el = line.find(_qname(CBC_NS, qty_tag))
        line_total = quantize_money(_text(line, CBC_NS, "LineExtensionAmount") or "0.00")
        item_el = line.find(_qname(CAC_NS, "Item"))
        std_id = item_el.find(_qname(CAC_NS, "StandardItemIdentification")) if item_el is not None else None
        price_el = line.find(_qname(CAC_NS, "Price"))
        items.append(
            DianLineItem(
                line_number=int(id_raw) if id_raw and id_raw.isdigit() else len(items) + 1,
                code=_text(std_id, CBC_NS, "ID"),
                description=_text(item_el, CBC_NS, "Description"),
                quantity=quantize_money((qty_el.text or "1.00") if qty_el is not None else "1.00"),
                unit_code=qty_el.get("unitCode") if qty_el is not None else None,
                unit_price=quantize_money(_text(price_el, CBC_NS, "PriceAmount") or str(line_total)),
                line_total=line_total,
                taxes=_parse_taxes(line, "TaxTotal"),
            )
        )

    if not number or not uuid or supplier_el is None or customer_el is None or monetary is None or not items:
        raise DianError("missing_required_node", "Document is missing required UBL nodes.")

    num_match = re.fullmatch(r"([A-Za-z-]+)?([0-9]+)", number)
    prof = _text(inner, CBC_NS, "ProfileExecutionID")
    env: DianEnvironment | None = "Production" if prof == "1" else "Habilitation" if prof == "2" else None

    sup_party = supplier_el.find(_qname(CAC_NS, "Party"))
    sup_tax = sup_party.find(_qname(CAC_NS, "PartyTaxScheme")) if sup_party is not None else None
    sup_comp = sup_tax.find(_qname(CBC_NS, "CompanyID")) if sup_tax is not None else None
    sup_nit = (sup_comp.text or "").strip() if sup_comp is not None and sup_comp.text else None
    sup_dv = sup_comp.get("schemeID") if sup_comp is not None else None
    if not sup_dv and sup_nit and re.fullmatch(r"[0-9]{1,15}", sup_nit):
        sup_dv = str(calculate_verification_digit(sup_nit))
    tax_level_raw = _text(sup_tax, CBC_NS, "TaxLevelCode") or ""
    sup_addr = sup_party.find(f"{_qname(CAC_NS, 'PhysicalLocation')}/{_qname(CAC_NS, 'Address')}") if sup_party is not None else None
    sup_country = sup_addr.find(_qname(CAC_NS, "Country")) if sup_addr is not None else None
    sup_contact = sup_party.find(_qname(CAC_NS, "Contact")) if sup_party is not None else None

    supplier = DianSupplier(
        nit=sup_nit,
        dv=sup_dv,
        registration_name=_text(sup_tax, CBC_NS, "RegistrationName"),
        commercial_name=_text(sup_party.find(_qname(CAC_NS, "PartyName")) if sup_party is not None else None, CBC_NS, "Name"),
        tax_level_codes=[s.strip() for s in re.split(r"[;,]", tax_level_raw) if s.strip()],
        city=_text(sup_addr, CBC_NS, "CityName"),
        department=_text(sup_addr, CBC_NS, "Department"),
        country_code=_text(sup_country, CBC_NS, "IdentificationCode"),
        email=_text(sup_contact, CBC_NS, "ElectronicMail"),
    )

    cust_party = customer_el.find(_qname(CAC_NS, "Party"))
    cust_tax = cust_party.find(_qname(CAC_NS, "PartyTaxScheme")) if cust_party is not None else None
    cust_comp = cust_tax.find(_qname(CBC_NS, "CompanyID")) if cust_tax is not None else None
    cust_contact = cust_party.find(_qname(CAC_NS, "Contact")) if cust_party is not None else None
    customer = DianCustomer(
        identification_type=cust_comp.get("schemeName") if cust_comp is not None else None,
        identification_number=(cust_comp.text or "").strip() if cust_comp is not None and cust_comp.text else None,
        dv=cust_comp.get("schemeID") if cust_comp is not None else None,
        registration_name=_text(cust_tax, CBC_NS, "RegistrationName"),
        email=_text(cust_contact, CBC_NS, "ElectronicMail"),
    )

    pay_el = inner.find(_qname(CAC_NS, "PaymentMeans"))
    payment = (
        DianPayment(
            payment_means_id=_text(pay_el, CBC_NS, "ID"),
            payment_means_code=_text(pay_el, CBC_NS, "PaymentMeansCode"),
            payment_due_date=_text(pay_el, CBC_NS, "PaymentDueDate"),
        )
        if pay_el is not None
        else None
    )

    return DianDocument(
        document_type=doc_type,
        is_attached_document=is_attached,
        number=number,
        prefix=num_match.group(1) if num_match else None,
        consecutive=num_match.group(2) if num_match else None,
        cufe=uuid,
        issue_date=_text(inner, CBC_NS, "IssueDate"),
        issue_time=_text(inner, CBC_NS, "IssueTime"),
        due_date=_text(inner, CBC_NS, "DueDate"),
        currency=_text(inner, CBC_NS, "DocumentCurrencyCode"),
        environment=env,
        supplier=supplier,
        customer=customer,
        totals=DianTotals(
            line_extension_amount=quantize_money(_text(monetary, CBC_NS, "LineExtensionAmount") or "0.00"),
            tax_exclusive_amount=quantize_money(_text(monetary, CBC_NS, "TaxExclusiveAmount") or "0.00"),
            tax_inclusive_amount=quantize_money(_text(monetary, CBC_NS, "TaxInclusiveAmount") or "0.00"),
            allowance_total_amount=quantize_money(_text(monetary, CBC_NS, "AllowanceTotalAmount") or "0.00"),
            charge_total_amount=quantize_money(_text(monetary, CBC_NS, "ChargeTotalAmount") or "0.00"),
            payable_amount=quantize_money(_text(monetary, CBC_NS, "PayableAmount") or "0.00"),
        ),
        taxes=_parse_taxes(inner, "TaxTotal"),
        withholdings=_parse_taxes(inner, "WithholdingTaxTotal"),
        payment=payment,
        items=items,
        dian_validation=validation,
    )


def extract_taxes_breakdown(xml_or_doc: str | DianDocument) -> TaxBreakdown:
    doc = parse_dian_xml(xml_or_doc) if isinstance(xml_or_doc, str) else xml_or_doc
    line_taxes = [t for item in doc.items for t in item.taxes]
    total_taxes = sum((t.tax_amount for t in doc.taxes), Decimal("0.00"))
    total_withholdings = sum((w.tax_amount for w in doc.withholdings), Decimal("0.00"))
    warnings: list[str] = []
    if doc.totals.tax_exclusive_amount + total_taxes != doc.totals.tax_inclusive_amount:
        warnings.append("Document tax_exclusive_amount + document taxes does not equal tax_inclusive_amount.")
    return TaxBreakdown(
        document_taxes=doc.taxes,
        line_taxes=line_taxes,
        withholdings=doc.withholdings,
        total_taxes_amount=total_taxes,
        total_withholdings_amount=total_withholdings,
        reconciled=len(warnings) == 0,
        warnings=warnings,
    )


def extract_payment_and_refs(xml_or_doc: str | DianDocument) -> PaymentAndRefs:
    inner: etree._Element | None = None
    if isinstance(xml_or_doc, str):
        root = parse_xml_hardened(xml_or_doc)
        inner, _, _ = _unwrap_attached(root)
        doc = parse_dian_xml(xml_or_doc)
    else:
        doc = xml_or_doc

    pm_id = doc.payment.payment_means_id if doc.payment else None
    pay_type: Literal["contado", "credito"] | None = "contado" if pm_id == "1" else "credito" if pm_id == "2" else None

    billing_refs: list[DocumentReferenceItem] = []
    order_refs: list[DocumentReferenceItem] = []
    despatch_refs: list[DocumentReferenceItem] = []

    if inner is not None:
        for br in inner.findall(_qname(CAC_NS, "BillingReference")):
            inv_ref = br.find(_qname(CAC_NS, "InvoiceDocumentReference"))
            target = inv_ref if inv_ref is not None else br
            ref_id = _text(target, CBC_NS, "ID")
            if ref_id:
                billing_refs.append(
                    DocumentReferenceItem(
                        id=ref_id,
                        uuid=_text(target, CBC_NS, "UUID"),
                        issue_date=_text(target, CBC_NS, "IssueDate"),
                    )
                )
        for or_ref in inner.findall(_qname(CAC_NS, "OrderReference")):
            ref_id = _text(or_ref, CBC_NS, "ID")
            if ref_id:
                order_refs.append(DocumentReferenceItem(id=ref_id))
        for d_ref in inner.findall(_qname(CAC_NS, "DespatchDocumentReference")):
            ref_id = _text(d_ref, CBC_NS, "ID")
            if ref_id:
                despatch_refs.append(DocumentReferenceItem(id=ref_id))

    return PaymentAndRefs(
        payment_type=pay_type,
        payment_means_id=pm_id,
        payment_means_code=doc.payment.payment_means_code if doc.payment else None,
        payment_due_date=(doc.payment.payment_due_date if doc.payment else None) or doc.due_date,
        billing_references=billing_refs,
        order_references=order_refs,
        despatch_references=despatch_refs,
    )
