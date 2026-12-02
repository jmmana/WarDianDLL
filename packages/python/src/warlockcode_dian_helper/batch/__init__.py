"""Batch validation of DIAN XML documents and bounded ZIP archives."""

from __future__ import annotations

import io
import zipfile
from decimal import Decimal
from pathlib import Path, PurePosixPath
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from ..core import DianError, DianErrorCode
from ..cufe import CufeTaxAmount, CufeVerificationInput, verify_cufe_or_cude
from ..nit import validate_nit
from ..security import verify_official_signing_certificates
from ..xml import extract_taxes_breakdown, parse_dian_xml, validate_xml_structure


class BatchInputItem(BaseModel):
    model_config = ConfigDict(frozen=True)

    kind: Literal["xml", "file", "zip"]
    name: str | None = None
    xml: str | None = None
    path: str | None = None
    data: bytes | None = None


class BatchValidationOptions(BaseModel):
    model_config = ConfigDict(frozen=True)

    max_documents: int = 100
    max_entry_bytes: int = 10 * 1024 * 1024
    max_total_uncompressed_bytes: int = 50 * 1024 * 1024
    max_compression_ratio: float = 100.0
    verify_nit: bool = True
    verify_taxes: bool = True
    verify_signature: bool = False
    cufe_secret_key: str | None = None


class BatchDocumentResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    name: str
    is_valid: bool
    document_type: str | None = None
    number: str | None = None
    payable_amount: Decimal = Decimal("0.00")
    tax_amount: Decimal = Decimal("0.00")
    error_code: DianErrorCode | None = None
    error_message: str | None = None
    warnings: list[str] = Field(default_factory=list)


class BatchReport(BaseModel):
    model_config = ConfigDict(frozen=True)

    total_documents: int
    valid_documents: int
    invalid_documents: int
    aggregate_payable_amount: Decimal
    aggregate_tax_amount: Decimal
    error_counts: dict[str, int]
    documents: list[BatchDocumentResult]


def _is_unsafe_zip_path(entry_name: str) -> bool:
    if not entry_name or entry_name.startswith(("/", "\\")):
        return True
    if len(entry_name) >= 2 and entry_name[1] == ":":
        return True
    parts = entry_name.replace("\\", "/").split("/")
    return ".." in parts


def _validate_single(name: str, xml: str, options: BatchValidationOptions) -> BatchDocumentResult:
    structure = validate_xml_structure(xml)
    if not structure.is_valid:
        return BatchDocumentResult(
            name=name,
            is_valid=False,
            document_type=structure.document_type,
            error_code=structure.error_code,
            error_message=structure.error_message,
        )

    doc = parse_dian_xml(xml)
    tb = extract_taxes_breakdown(doc)
    warnings = tb.warnings if options.verify_taxes else []

    if options.verify_nit and doc.supplier.nit:
        dv_val = int(doc.supplier.dv) if doc.supplier.dv and doc.supplier.dv.isdigit() else None
        nit_res = validate_nit(doc.supplier.nit, dv_val)
        if not nit_res.is_valid:
            return BatchDocumentResult(
                name=name,
                is_valid=False,
                document_type=doc.document_type,
                number=doc.number,
                payable_amount=doc.totals.payable_amount,
                tax_amount=tb.total_taxes_amount,
                error_code=nit_res.error_code,  # type: ignore[arg-type]
                error_message=nit_res.error_message,
                warnings=warnings,
            )

    if options.cufe_secret_key and doc.cufe and doc.issue_date and doc.issue_time:
        cufe_res = verify_cufe_or_cude(
            CufeVerificationInput(
                document_type=doc.document_type,
                environment="2" if doc.environment == "Habilitation" else "1",
                number=doc.number,
                issue_date=doc.issue_date,
                issue_time=doc.issue_time,
                subtotal_amount=doc.totals.tax_exclusive_amount,
                taxes=[CufeTaxAmount(code=t.code, amount=t.tax_amount) for t in doc.taxes],
                total_amount=doc.totals.payable_amount,
                supplier_nit=doc.supplier.nit or "",
                customer_id=doc.customer.identification_number or "",
                secret_key=options.cufe_secret_key,
            ),
            doc.cufe,
        )
        if not cufe_res.is_valid:
            return BatchDocumentResult(
                name=name,
                is_valid=False,
                document_type=doc.document_type,
                number=doc.number,
                payable_amount=doc.totals.payable_amount,
                tax_amount=tb.total_taxes_amount,
                error_code=cufe_res.error_code,
                error_message=cufe_res.error_message,
                warnings=warnings,
            )

    if options.verify_signature:
        sig_res = verify_official_signing_certificates(xml)
        if not sig_res.is_valid:
            return BatchDocumentResult(
                name=name,
                is_valid=False,
                document_type=doc.document_type,
                number=doc.number,
                payable_amount=doc.totals.payable_amount,
                tax_amount=tb.total_taxes_amount,
                error_code=sig_res.error_code,
                error_message=sig_res.error_message,
                warnings=warnings,
            )

    return BatchDocumentResult(
        name=name,
        is_valid=True,
        document_type=doc.document_type,
        number=doc.number,
        payable_amount=doc.totals.payable_amount,
        tax_amount=tb.total_taxes_amount,
        warnings=warnings,
    )


def batch_validate_invoices(
    inputs: list[str | BatchInputItem],
    options: BatchValidationOptions | None = None,
) -> BatchReport:
    opts = options or BatchValidationOptions()
    results: list[BatchDocumentResult] = []
    error_counts: dict[str, int] = {}
    total_payable = Decimal("0.00")
    total_tax = Decimal("0.00")

    def record(res: BatchDocumentResult) -> None:
        nonlocal total_payable, total_tax
        results.append(res)
        if res.is_valid:
            total_payable += res.payable_amount
            total_tax += res.tax_amount
        elif res.error_code:
            error_counts[res.error_code] = error_counts.get(res.error_code, 0) + 1

    for idx, item in enumerate(inputs, start=1):
        if isinstance(item, str):
            record(_validate_single(f"document-{idx}.xml", item, opts))
        elif item.kind == "xml":
            record(_validate_single(item.name or f"document-{idx}.xml", item.xml or "", opts))
        elif item.kind == "file" and item.path:
            p = Path(item.path)
            record(_validate_single(p.name, p.read_text(encoding="utf-8"), opts))
        elif item.kind == "zip":
            try:
                raw = item.data if item.data is not None else Path(item.path or "").read_bytes()
                with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
                    total_uncompressed = 0
                    extracted: list[tuple[str, str]] = []
                    for info in zf.infolist():
                        if _is_unsafe_zip_path(info.filename):
                            raise DianError("invalid_zip", f"Unsafe ZIP path: {info.filename}")
                        if info.is_dir():
                            continue
                        lower = info.filename.lower()
                        if lower.endswith(".zip"):
                            raise DianError("invalid_zip", "Nested ZIPs are prohibited.")
                        if not lower.endswith(".xml"):
                            continue
                        if len(extracted) + 1 > opts.max_documents:
                            raise DianError("invalid_zip", "ZIP XML count exceeds max_documents.")
                        if info.file_size > opts.max_entry_bytes:
                            raise DianError("invalid_zip", "ZIP entry exceeds max_entry_bytes.")
                        if info.compress_size > 0 and info.file_size / info.compress_size > opts.max_compression_ratio:
                            raise DianError("invalid_zip", "ZIP compression ratio exceeds limit.")
                        total_uncompressed += info.file_size
                        if total_uncompressed > opts.max_total_uncompressed_bytes:
                            raise DianError("invalid_zip", "ZIP total uncompressed bytes exceeds limit.")
                        data = zf.read(info.filename)
                        if len(data) > opts.max_entry_bytes:
                            raise DianError("invalid_zip", "Decompressed ZIP entry exceeds max_entry_bytes.")
                        base_name = PurePosixPath(info.filename.replace("\\", "/")).name
                        extracted.append((base_name, data.decode("utf-8")))
                    for name, xml_text in sorted(extracted, key=lambda pair: pair[0]):
                        record(_validate_single(name, xml_text, opts))
            except DianError as exc:
                record(
                    BatchDocumentResult(
                        name=Path(item.path).name if item.path else f"archive-{idx}.zip",
                        is_valid=False,
                        error_code=exc.code,
                        error_message=str(exc),
                    )
                )
            except zipfile.BadZipFile as exc:
                record(
                    BatchDocumentResult(
                        name=Path(item.path).name if item.path else f"archive-{idx}.zip",
                        is_valid=False,
                        error_code="invalid_zip",
                        error_message=str(exc),
                    )
                )

    valid_docs = sum(1 for r in results if r.is_valid)
    return BatchReport(
        total_documents=sum(1 for r in results if r.error_code != "invalid_zip"),
        valid_documents=valid_docs,
        invalid_documents=len(results) - valid_docs,
        aggregate_payable_amount=total_payable,
        aggregate_tax_amount=total_tax,
        error_counts=error_counts,
        documents=results,
    )
