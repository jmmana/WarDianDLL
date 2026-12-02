import {
  DianError,
  normalizeDecimal2,
  parseDecimalScaled,
  sumDecimalStrings,
  type DianCustomer,
  type DianDocument,
  type DianDocumentType,
  type DianEnvironment,
  type DianErrorCode,
  type DianLineItem,
  type DianPayment,
  type DianSupplier,
  type DianTaxEntry,
  type DianTotals,
  type DianValidation,
} from "../core/index.js";
import { calculateVerificationDigit } from "../nit/index.js";

export const UBL_NS = {
  INVOICE: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  CREDIT_NOTE: "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2",
  DEBIT_NOTE: "urn:oasis:names:specification:ubl:schema:xsd:DebitNote-2",
  ATTACHED_DOC: "urn:oasis:names:specification:ubl:schema:xsd:AttachedDocument-2",
  APP_RESPONSE: "urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2",
  CBC: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
  CAC: "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
} as const;

export interface XmlParseOptions {
  maxInputBytes?: number;
  maxDepth?: number;
}

export interface XmlNode {
  rawTag: string;
  localName: string;
  namespaceUri: string;
  attributes: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export interface XmlStructureValidationResult {
  isValid: boolean;
  documentType: DianDocumentType | null;
  errorCode: DianErrorCode | null;
  errorMessage: string | null;
}

export interface TaxBreakdown {
  documentTaxes: DianTaxEntry[];
  lineTaxes: DianTaxEntry[];
  withholdings: DianTaxEntry[];
  totalTaxesAmount: string;
  totalWithholdingsAmount: string;
  reconciled: boolean;
  warnings: string[];
}

export interface DocumentReferenceItem {
  id: string;
  uuid: string | null;
  issueDate: string | null;
}

export interface PaymentAndRefs {
  paymentType: "contado" | "credito" | null;
  paymentMeansId: string | null;
  paymentMeansCode: string | null;
  paymentDueDate: string | null;
  billingReferences: DocumentReferenceItem[];
  orderReferences: DocumentReferenceItem[];
  despatchReferences: DocumentReferenceItem[];
}

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_DEPTH = 64;

function decodeXmlEntities(input: string): string {
  return input.replace(/&(amp|lt|gt|quot|apos|#([0-9]+)|#x([0-9a-fA-F]+));/g, (full, name, dec, hex) => {
    if (name === "amp") return "&";
    if (name === "lt") return "<";
    if (name === "gt") return ">";
    if (name === "quot") return '"';
    if (name === "apos") return "'";
    if (dec) return String.fromCodePoint(Number.parseInt(dec, 10));
    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
    return full;
  });
}

function splitQName(qname: string): { prefix: string; localName: string } {
  const idx = qname.indexOf(":");
  if (idx === -1) return { prefix: "", localName: qname };
  return { prefix: qname.slice(0, idx), localName: qname.slice(idx + 1) };
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(rawAttrs)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? "");
  }
  return attrs;
}

/**
 * Hardened namespace-aware XML parser enforcing ADR 0003:
 * - Pre-scans and rejects <!DOCTYPE / <!ENTITY
 * - Enforces max byte length and max nesting depth
 * - Zero external network or entity expansion
 */
export function parseXmlTree(xmlContent: string, options: XmlParseOptions = {}): XmlNode {
  if (typeof xmlContent !== "string" || !xmlContent.trim()) {
    throw new DianError("invalid_xml", "XML content must be a non-empty string.");
  }
  const maxBytes = options.maxInputBytes ?? DEFAULT_MAX_BYTES;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  if (Buffer.byteLength(xmlContent, "utf8") > maxBytes) {
    throw new DianError("invalid_xml", "XML input exceeds maximum allowed size.");
  }
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xmlContent)) {
    throw new DianError("invalid_xml", "Prohibited DTD or ENTITY declaration detected.");
  }

  let pos = 0;
  const len = xmlContent.length;
  const stack: Array<{ node: XmlNode; nsMap: Record<string, string> }> = [];
  let root: XmlNode | null = null;

  while (pos < len) {
    const lt = xmlContent.indexOf("<", pos);
    if (lt === -1) {
      const trailing = xmlContent.slice(pos).trim();
      if (trailing.length > 0 && stack.length === 0) {
        throw new DianError("invalid_xml", "Unexpected trailing text outside XML root.");
      }
      break;
    }

    if (lt > pos && stack.length > 0) {
      stack[stack.length - 1].node.text += decodeXmlEntities(xmlContent.slice(pos, lt));
    } else if (lt > pos && xmlContent.slice(pos, lt).trim().length > 0) {
      throw new DianError("invalid_xml", "Unexpected text before XML root element.");
    }

    if (xmlContent.startsWith("<?", lt)) {
      const endPi = xmlContent.indexOf("?>", lt + 2);
      if (endPi === -1) throw new DianError("invalid_xml", "Unterminated processing instruction.");
      pos = endPi + 2;
      continue;
    }

    if (xmlContent.startsWith("<!--", lt)) {
      const endComment = xmlContent.indexOf("-->", lt + 4);
      if (endComment === -1) throw new DianError("invalid_xml", "Unterminated XML comment.");
      pos = endComment + 3;
      continue;
    }

    if (xmlContent.startsWith("<![CDATA[", lt)) {
      const endCdata = xmlContent.indexOf("]]>", lt + 9);
      if (endCdata === -1) throw new DianError("invalid_xml", "Unterminated CDATA section.");
      if (stack.length > 0) {
        stack[stack.length - 1].node.text += xmlContent.slice(lt + 9, endCdata);
      }
      pos = endCdata + 3;
      continue;
    }

    const gt = xmlContent.indexOf(">", lt + 1);
    if (gt === -1) throw new DianError("invalid_xml", "Unterminated XML tag.");

    const rawTagBody = xmlContent.slice(lt + 1, gt).trim();
    if (!rawTagBody) throw new DianError("invalid_xml", "Empty XML tag.");

    if (rawTagBody.startsWith("/")) {
      const closeName = rawTagBody.slice(1).trim();
      const top = stack.pop();
      if (!top || top.node.rawTag !== closeName) {
        throw new DianError("invalid_xml", `Mismatched closing tag </${closeName}>.`);
      }
      pos = gt + 1;
      continue;
    }

    const selfClosing = rawTagBody.endsWith("/");
    const cleanBody = selfClosing ? rawTagBody.slice(0, -1).trim() : rawTagBody;
    const spaceMatch = /^([A-Za-z_][\w:.-]*)([\s\S]*)$/.exec(cleanBody);
    if (!spaceMatch) {
      throw new DianError("invalid_xml", "Malformed XML element name.");
    }

    const rawTag = spaceMatch[1];
    const attrs = parseAttributes(spaceMatch[2]);
    const parentNs = stack.length > 0 ? stack[stack.length - 1].nsMap : {};
    const nsMap: Record<string, string> = { ...parentNs };
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "xmlns") nsMap[""] = v;
      else if (k.startsWith("xmlns:")) nsMap[k.slice(6)] = v;
    }

    const { prefix, localName } = splitQName(rawTag);
    const namespaceUri = nsMap[prefix] ?? "";

    const node: XmlNode = {
      rawTag,
      localName,
      namespaceUri,
      attributes: attrs,
      children: [],
      text: "",
    };

    if (stack.length === 0) {
      if (root !== null) {
        throw new DianError("invalid_xml", "Multiple root XML elements are not allowed.");
      }
      root = node;
    } else {
      stack[stack.length - 1].node.children.push(node);
    }

    if (!selfClosing) {
      if (stack.length + 1 > maxDepth) {
        throw new DianError("invalid_xml", `XML nesting depth exceeds maximum of ${maxDepth}.`);
      }
      stack.push({ node, nsMap });
    }

    pos = gt + 1;
  }

  if (stack.length !== 0 || root === null) {
    throw new DianError("invalid_xml", "Unclosed XML tags or missing root element.");
  }
  return root;
}

function child(node: XmlNode | null, localName: string, namespaceUri?: string): XmlNode | null {
  if (!node) return null;
  for (const c of node.children) {
    if (c.localName === localName && (!namespaceUri || c.namespaceUri === namespaceUri)) {
      return c;
    }
  }
  return null;
}

function children(node: XmlNode | null, localName: string, namespaceUri?: string): XmlNode[] {
  if (!node) return [];
  return node.children.filter((c) => c.localName === localName && (!namespaceUri || c.namespaceUri === namespaceUri));
}

function textOf(node: XmlNode | null, localName: string, namespaceUri?: string): string | null {
  const c = child(node, localName, namespaceUri);
  if (!c) return null;
  const t = c.text.trim();
  return t.length > 0 ? t : null;
}

function detectDocumentType(root: XmlNode): DianDocumentType | "AttachedDocument" | null {
  if (root.localName === "Invoice" && root.namespaceUri === UBL_NS.INVOICE) return "Invoice";
  if (root.localName === "CreditNote" && root.namespaceUri === UBL_NS.CREDIT_NOTE) return "CreditNote";
  if (root.localName === "DebitNote" && root.namespaceUri === UBL_NS.DEBIT_NOTE) return "DebitNote";
  if (root.localName === "AttachedDocument" && root.namespaceUri === UBL_NS.ATTACHED_DOC) return "AttachedDocument";
  return null;
}

function unwrapAttached(root: XmlNode, options: XmlParseOptions): {
  innerRoot: XmlNode;
  isAttachedDocument: boolean;
  dianValidation: DianValidation | null;
} {
  const kind = detectDocumentType(root);
  if (kind !== "AttachedDocument") {
    return { innerRoot: root, isAttachedDocument: false, dianValidation: null };
  }

  const attachment = child(root, "Attachment", UBL_NS.CAC);
  const extRef = child(attachment, "ExternalReference", UBL_NS.CAC);
  const innerXml = textOf(extRef, "Description", UBL_NS.CBC);
  if (!innerXml) {
    throw new DianError("missing_required_node", "AttachedDocument is missing inner XML payload.");
  }
  const innerRoot = parseXmlTree(innerXml, options);

  let dianValidation: DianValidation | null = null;
  const parentLine = child(root, "ParentDocumentLineReference", UBL_NS.CAC);
  const docRef = child(parentLine, "DocumentReference", UBL_NS.CAC);
  const respAttachment = child(docRef, "Attachment", UBL_NS.CAC);
  const respExtRef = child(respAttachment, "ExternalReference", UBL_NS.CAC);
  const respXml = textOf(respExtRef, "Description", UBL_NS.CBC);
  if (respXml) {
    const respRoot = parseXmlTree(respXml, options);
    if (respRoot.localName === "ApplicationResponse" && respRoot.namespaceUri === UBL_NS.APP_RESPONSE) {
      const docResp = child(respRoot, "DocumentResponse", UBL_NS.CAC);
      const response = child(docResp, "Response", UBL_NS.CAC);
      const responseCode = textOf(response, "ResponseCode", UBL_NS.CBC);
      const statusDescription = textOf(response, "Description", UBL_NS.CBC);
      const rDate = textOf(respRoot, "IssueDate", UBL_NS.CBC);
      const rTime = textOf(respRoot, "IssueTime", UBL_NS.CBC);
      dianValidation = {
        validated: responseCode === "02",
        responseCode,
        statusDescription,
        validationDate: rDate && rTime ? `${rDate}T${rTime}` : rDate,
      };
    }
  }

  return { innerRoot, isAttachedDocument: true, dianValidation };
}

function parseTaxEntries(parent: XmlNode): DianTaxEntry[] {
  const entries: DianTaxEntry[] = [];
  for (const taxTotal of children(parent, "TaxTotal", UBL_NS.CAC)) {
    for (const sub of children(taxTotal, "TaxSubtotal", UBL_NS.CAC)) {
      const cat = child(sub, "TaxCategory", UBL_NS.CAC);
      const scheme = child(cat, "TaxScheme", UBL_NS.CAC);
      const code = textOf(scheme, "ID", UBL_NS.CBC) ?? "ZZ";
      const name = textOf(scheme, "Name", UBL_NS.CBC);
      const taxable = textOf(sub, "TaxableAmount", UBL_NS.CBC) ?? "0.00";
      const percent = textOf(cat, "Percent", UBL_NS.CBC) ?? "0.00";
      const amount = textOf(sub, "TaxAmount", UBL_NS.CBC) ?? "0.00";
      entries.push({
        code,
        name,
        taxableAmount: normalizeDecimal2(taxable),
        percent: normalizeDecimal2(percent),
        taxAmount: normalizeDecimal2(amount),
      });
    }
  }
  return entries;
}

function parseWithholdingEntries(parent: XmlNode): DianTaxEntry[] {
  const entries: DianTaxEntry[] = [];
  for (const taxTotal of children(parent, "WithholdingTaxTotal", UBL_NS.CAC)) {
    for (const sub of children(taxTotal, "TaxSubtotal", UBL_NS.CAC)) {
      const cat = child(sub, "TaxCategory", UBL_NS.CAC);
      const scheme = child(cat, "TaxScheme", UBL_NS.CAC);
      const code = textOf(scheme, "ID", UBL_NS.CBC) ?? "06";
      const name = textOf(scheme, "Name", UBL_NS.CBC);
      const taxable = textOf(sub, "TaxableAmount", UBL_NS.CBC) ?? "0.00";
      const percent = textOf(cat, "Percent", UBL_NS.CBC) ?? "0.00";
      const amount = textOf(sub, "TaxAmount", UBL_NS.CBC) ?? "0.00";
      entries.push({
        code,
        name,
        taxableAmount: normalizeDecimal2(taxable),
        percent: normalizeDecimal2(percent),
        taxAmount: normalizeDecimal2(amount),
      });
    }
  }
  return entries;
}

function splitNumberPrefix(docNumber: string): { prefix: string | null; consecutive: string | null } {
  const m = /^([A-Za-z-]+)?([0-9]+)$/.exec(docNumber.trim());
  if (!m) return { prefix: null, consecutive: null };
  return { prefix: m[1] || null, consecutive: m[2] || null };
}

function parseLineItems(root: XmlNode, docType: DianDocumentType): DianLineItem[] {
  const lineTag =
    docType === "Invoice" ? "InvoiceLine" : docType === "CreditNote" ? "CreditNoteLine" : "DebitNoteLine";
  const qtyTag =
    docType === "Invoice" ? "InvoicedQuantity" : docType === "CreditNote" ? "CreditedQuantity" : "DebitedQuantity";

  const items: DianLineItem[] = [];
  for (const line of children(root, lineTag, UBL_NS.CAC)) {
    const idRaw = textOf(line, "ID", UBL_NS.CBC) ?? String(items.length + 1);
    const qtyNode = child(line, qtyTag, UBL_NS.CBC);
    const quantity = normalizeDecimal2(qtyNode?.text.trim() || "1.00");
    const unitCode = qtyNode?.attributes.unitCode ?? null;
    const lineTotal = normalizeDecimal2(textOf(line, "LineExtensionAmount", UBL_NS.CBC) ?? "0.00");
    const itemNode = child(line, "Item", UBL_NS.CAC);
    const stdId = child(itemNode, "StandardItemIdentification", UBL_NS.CAC);
    const code = textOf(stdId, "ID", UBL_NS.CBC);
    const description = textOf(itemNode, "Description", UBL_NS.CBC);
    const priceNode = child(line, "Price", UBL_NS.CAC);
    const unitPrice = normalizeDecimal2(textOf(priceNode, "PriceAmount", UBL_NS.CBC) ?? lineTotal);

    items.push({
      lineNumber: Number.parseInt(idRaw, 10) || items.length + 1,
      code,
      description,
      quantity,
      unitCode,
      unitPrice,
      lineTotal,
      taxes: parseTaxEntries(line),
    });
  }
  return items;
}

export function validateXmlStructure(xmlContent: string, options: XmlParseOptions = {}): XmlStructureValidationResult {
  let root: XmlNode;
  try {
    root = parseXmlTree(xmlContent, options);
  } catch (err) {
    if (err instanceof DianError) {
      return { isValid: false, documentType: null, errorCode: err.code, errorMessage: err.message };
    }
    return { isValid: false, documentType: null, errorCode: "invalid_xml", errorMessage: "Malformed XML." };
  }

  const topType = detectDocumentType(root);
  if (!topType) {
    return {
      isValid: false,
      documentType: null,
      errorCode: "unsupported_document_type",
      errorMessage: `Unsupported UBL root element: ${root.localName}`,
    };
  }

  let innerRoot: XmlNode;
  let docType: DianDocumentType;
  try {
    const unwrapped = unwrapAttached(root, options);
    innerRoot = unwrapped.innerRoot;
    const detected = detectDocumentType(innerRoot);
    if (!detected || detected === "AttachedDocument") {
      return {
        isValid: false,
        documentType: null,
        errorCode: "unsupported_document_type",
        errorMessage: "Unsupported inner UBL document type.",
      };
    }
    docType = detected;
  } catch (err) {
    if (err instanceof DianError) {
      return { isValid: false, documentType: null, errorCode: err.code, errorMessage: err.message };
    }
    return { isValid: false, documentType: null, errorCode: "invalid_xml", errorMessage: "Invalid AttachedDocument." };
  }

  const uuid = textOf(innerRoot, "UUID", UBL_NS.CBC);
  const supplier = child(innerRoot, "AccountingSupplierParty", UBL_NS.CAC);
  const customer = child(innerRoot, "AccountingCustomerParty", UBL_NS.CAC);
  const monetary =
    child(innerRoot, "LegalMonetaryTotal", UBL_NS.CAC) ?? child(innerRoot, "RequestedMonetaryTotal", UBL_NS.CAC);
  const lineTag =
    docType === "Invoice" ? "InvoiceLine" : docType === "CreditNote" ? "CreditNoteLine" : "DebitNoteLine";
  const lines = children(innerRoot, lineTag, UBL_NS.CAC);

  if (!uuid || !supplier || !customer || !monetary || lines.length === 0) {
    return {
      isValid: false,
      documentType: docType,
      errorCode: "missing_required_node",
      errorMessage: "Document is missing one or more required nodes (UUID, supplier, customer, totals, or lines).",
    };
  }

  return { isValid: true, documentType: docType, errorCode: null, errorMessage: null };
}

export function parseDianXml(xmlContent: string, options: XmlParseOptions = {}): DianDocument {
  const root = parseXmlTree(xmlContent, options);
  const topType = detectDocumentType(root);
  if (!topType) {
    throw new DianError("unsupported_document_type", `Unsupported UBL root element: ${root.localName}`);
  }

  const { innerRoot, isAttachedDocument, dianValidation } = unwrapAttached(root, options);
  const docType = detectDocumentType(innerRoot);
  if (!docType || docType === "AttachedDocument") {
    throw new DianError("unsupported_document_type", `Unsupported inner document element: ${innerRoot.localName}`);
  }

  const number = textOf(innerRoot, "ID", UBL_NS.CBC);
  const cufe = textOf(innerRoot, "UUID", UBL_NS.CBC);
  const supplierNode = child(innerRoot, "AccountingSupplierParty", UBL_NS.CAC);
  const customerNode = child(innerRoot, "AccountingCustomerParty", UBL_NS.CAC);
  const monetary =
    child(innerRoot, "LegalMonetaryTotal", UBL_NS.CAC) ?? child(innerRoot, "RequestedMonetaryTotal", UBL_NS.CAC);
  const items = parseLineItems(innerRoot, docType);

  if (!number || !cufe || !supplierNode || !customerNode || !monetary || items.length === 0) {
    throw new DianError(
      "missing_required_node",
      "Document is missing required nodes (ID, UUID, supplier, customer, totals, or line items).",
    );
  }

  const { prefix, consecutive } = splitNumberPrefix(number);
  const profileExec = textOf(innerRoot, "ProfileExecutionID", UBL_NS.CBC);
  const environment: DianEnvironment | null =
    profileExec === "1" ? "Production" : profileExec === "2" ? "Habilitation" : null;

  const supParty = child(supplierNode, "Party", UBL_NS.CAC);
  const supTax = child(supParty, "PartyTaxScheme", UBL_NS.CAC);
  const supCompanyNode = child(supTax, "CompanyID", UBL_NS.CBC);
  const supNit = supCompanyNode?.text.trim() || null;
  let supDv = supCompanyNode?.attributes.schemeID ?? null;
  if (!supDv && supNit && /^[0-9]{1,15}$/.test(supNit)) {
    supDv = String(calculateVerificationDigit(supNit));
  }
  const taxLevelRaw = textOf(supTax, "TaxLevelCode", UBL_NS.CBC);
  const supLoc = child(supParty, "PhysicalLocation", UBL_NS.CAC);
  const supAddr = child(supLoc, "Address", UBL_NS.CAC);
  const supCountry = child(supAddr, "Country", UBL_NS.CAC);
  const supContact = child(supParty, "Contact", UBL_NS.CAC);

  const supplier: DianSupplier = {
    nit: supNit,
    dv: supDv,
    registrationName: textOf(supTax, "RegistrationName", UBL_NS.CBC),
    commercialName: textOf(child(supParty, "PartyName", UBL_NS.CAC), "Name", UBL_NS.CBC),
    taxLevelCodes: taxLevelRaw ? taxLevelRaw.split(/[;,]/).map((s) => s.trim()).filter(Boolean) : [],
    city: textOf(supAddr, "CityName", UBL_NS.CBC),
    department: textOf(supAddr, "Department", UBL_NS.CBC),
    countryCode: textOf(supCountry, "IdentificationCode", UBL_NS.CBC),
    email: textOf(supContact, "ElectronicMail", UBL_NS.CBC),
  };

  const custParty = child(customerNode, "Party", UBL_NS.CAC);
  const custTax = child(custParty, "PartyTaxScheme", UBL_NS.CAC);
  const custCompanyNode = child(custTax, "CompanyID", UBL_NS.CBC);
  const custId = custCompanyNode?.text.trim() || null;
  const custContact = child(custParty, "Contact", UBL_NS.CAC);

  const customer: DianCustomer = {
    identificationType: custCompanyNode?.attributes.schemeName ?? null,
    identificationNumber: custId,
    dv: custCompanyNode?.attributes.schemeID ?? null,
    registrationName: textOf(custTax, "RegistrationName", UBL_NS.CBC),
    email: textOf(custContact, "ElectronicMail", UBL_NS.CBC),
  };

  const totals: DianTotals = {
    lineExtensionAmount: normalizeDecimal2(textOf(monetary, "LineExtensionAmount", UBL_NS.CBC) ?? "0.00"),
    taxExclusiveAmount: normalizeDecimal2(textOf(monetary, "TaxExclusiveAmount", UBL_NS.CBC) ?? "0.00"),
    taxInclusiveAmount: normalizeDecimal2(textOf(monetary, "TaxInclusiveAmount", UBL_NS.CBC) ?? "0.00"),
    allowanceTotalAmount: normalizeDecimal2(textOf(monetary, "AllowanceTotalAmount", UBL_NS.CBC) ?? "0.00"),
    chargeTotalAmount: normalizeDecimal2(textOf(monetary, "ChargeTotalAmount", UBL_NS.CBC) ?? "0.00"),
    payableAmount: normalizeDecimal2(textOf(monetary, "PayableAmount", UBL_NS.CBC) ?? "0.00"),
  };

  const payNode = child(innerRoot, "PaymentMeans", UBL_NS.CAC);
  const payment: DianPayment | null = payNode
    ? {
        paymentMeansId: textOf(payNode, "ID", UBL_NS.CBC),
        paymentMeansCode: textOf(payNode, "PaymentMeansCode", UBL_NS.CBC),
        paymentDueDate: textOf(payNode, "PaymentDueDate", UBL_NS.CBC),
      }
    : null;

  return {
    documentType: docType,
    isAttachedDocument,
    number,
    prefix,
    consecutive,
    cufe,
    issueDate: textOf(innerRoot, "IssueDate", UBL_NS.CBC),
    issueTime: textOf(innerRoot, "IssueTime", UBL_NS.CBC),
    dueDate: textOf(innerRoot, "DueDate", UBL_NS.CBC),
    currency: textOf(innerRoot, "DocumentCurrencyCode", UBL_NS.CBC),
    environment,
    supplier,
    customer,
    totals,
    taxes: parseTaxEntries(innerRoot),
    withholdings: parseWithholdingEntries(innerRoot),
    payment,
    items,
    dianValidation,
  };
}

export function extractTaxesBreakdown(xmlOrDoc: string | DianDocument): TaxBreakdown {
  const doc = typeof xmlOrDoc === "string" ? parseDianXml(xmlOrDoc) : xmlOrDoc;
  const lineTaxes = doc.items.flatMap((item) => item.taxes);
  const totalTaxesAmount = sumDecimalStrings(doc.taxes.map((t) => t.taxAmount), 2);
  const totalWithholdingsAmount = sumDecimalStrings(doc.withholdings.map((w) => w.taxAmount), 2);

  const warnings: string[] = [];
  const taxInclusive = parseDecimalScaled(doc.totals.taxInclusiveAmount, 6);
  const taxExclusive = parseDecimalScaled(doc.totals.taxExclusiveAmount, 6);
  const taxesScaled = parseDecimalScaled(totalTaxesAmount, 6);
  if (taxExclusive + taxesScaled !== taxInclusive) {
    warnings.push("Document taxExclusiveAmount + documentTaxes does not equal taxInclusiveAmount.");
  }

  return {
    documentTaxes: doc.taxes,
    lineTaxes,
    withholdings: doc.withholdings,
    totalTaxesAmount,
    totalWithholdingsAmount,
    reconciled: warnings.length === 0,
    warnings,
  };
}

export function extractPaymentAndRefs(xmlOrDoc: string | DianDocument): PaymentAndRefs {
  let root: XmlNode | null = null;
  let doc: DianDocument;

  if (typeof xmlOrDoc === "string") {
    const parsedTop = parseXmlTree(xmlOrDoc);
    root = unwrapAttached(parsedTop, {}).innerRoot;
    doc = parseDianXml(xmlOrDoc);
  } else {
    doc = xmlOrDoc;
  }

  const paymentMeansId = doc.payment?.paymentMeansId ?? null;
  const paymentType = paymentMeansId === "1" ? "contado" : paymentMeansId === "2" ? "credito" : null;

  const billingReferences: DocumentReferenceItem[] = [];
  const orderReferences: DocumentReferenceItem[] = [];
  const despatchReferences: DocumentReferenceItem[] = [];

  if (root) {
    for (const br of children(root, "BillingReference", UBL_NS.CAC)) {
      const invRef = child(br, "InvoiceDocumentReference", UBL_NS.CAC) ?? br;
      const id = textOf(invRef, "ID", UBL_NS.CBC);
      if (id) {
        billingReferences.push({
          id,
          uuid: textOf(invRef, "UUID", UBL_NS.CBC),
          issueDate: textOf(invRef, "IssueDate", UBL_NS.CBC),
        });
      }
    }
    for (const orRef of children(root, "OrderReference", UBL_NS.CAC)) {
      const id = textOf(orRef, "ID", UBL_NS.CBC);
      if (id) {
        orderReferences.push({
          id,
          uuid: textOf(orRef, "UUID", UBL_NS.CBC),
          issueDate: textOf(orRef, "IssueDate", UBL_NS.CBC),
        });
      }
    }
    for (const dRef of children(root, "DespatchDocumentReference", UBL_NS.CAC)) {
      const id = textOf(dRef, "ID", UBL_NS.CBC);
      if (id) {
        despatchReferences.push({
          id,
          uuid: textOf(dRef, "UUID", UBL_NS.CBC),
          issueDate: textOf(dRef, "IssueDate", UBL_NS.CBC),
        });
      }
    }
  }

  return {
    paymentType,
    paymentMeansId,
    paymentMeansCode: doc.payment?.paymentMeansCode ?? null,
    paymentDueDate: doc.payment?.paymentDueDate ?? doc.dueDate ?? null,
    billingReferences,
    orderReferences,
    despatchReferences,
  };
}
