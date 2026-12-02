export type DianErrorCode =
  | "invalid_nit"
  | "invalid_dv"
  | "dv_mismatch"
  | "invalid_qr"
  | "untrusted_qr_host"
  | "invalid_input"
  | "hash_mismatch"
  | "invalid_xml"
  | "unsupported_document_type"
  | "missing_required_node"
  | "catalog_unknown"
  | "code_unknown"
  | "signature_missing"
  | "signature_invalid"
  | "certificate_expired"
  | "unsupported_algorithm"
  | "session_expired"
  | "captcha_rejected"
  | "portal_unavailable"
  | "document_not_found"
  | "invalid_zip";

export class DianError extends Error {
  readonly code: DianErrorCode;

  constructor(code: DianErrorCode, message: string) {
    super(message);
    this.name = "DianError";
    this.code = code;
  }
}

export type DianDocumentType = "Invoice" | "CreditNote" | "DebitNote";
export type DianEnvironment = "Production" | "Habilitation";

export interface DianSupplier {
  nit: string | null;
  dv: string | null;
  registrationName: string | null;
  commercialName: string | null;
  taxLevelCodes: string[];
  city: string | null;
  department: string | null;
  countryCode: string | null;
  email: string | null;
}

export interface DianCustomer {
  identificationType: string | null;
  identificationNumber: string | null;
  dv: string | null;
  registrationName: string | null;
  email: string | null;
}

export interface DianTotals {
  lineExtensionAmount: string;
  taxExclusiveAmount: string;
  taxInclusiveAmount: string;
  allowanceTotalAmount: string;
  chargeTotalAmount: string;
  payableAmount: string;
}

export interface DianTaxEntry {
  code: string;
  name: string | null;
  taxableAmount: string;
  percent: string;
  taxAmount: string;
}

export interface DianPayment {
  paymentMeansId: string | null;
  paymentMeansCode: string | null;
  paymentDueDate: string | null;
}

export interface DianLineItem {
  lineNumber: number;
  code: string | null;
  description: string | null;
  quantity: string;
  unitCode: string | null;
  unitPrice: string;
  lineTotal: string;
  taxes: DianTaxEntry[];
}

export interface DianValidation {
  validated: boolean;
  responseCode: string | null;
  statusDescription: string | null;
  validationDate: string | null;
}

export interface DianDocument {
  documentType: DianDocumentType;
  isAttachedDocument: boolean;
  number: string;
  prefix: string | null;
  consecutive: string | null;
  cufe: string | null;
  issueDate: string | null;
  issueTime: string | null;
  dueDate: string | null;
  currency: string | null;
  environment: DianEnvironment | null;
  supplier: DianSupplier;
  customer: DianCustomer;
  totals: DianTotals;
  taxes: DianTaxEntry[];
  withholdings: DianTaxEntry[];
  payment: DianPayment | null;
  items: DianLineItem[];
  dianValidation: DianValidation | null;
}

export interface CaptchaChallenge {
  sessionToken: string;
  captchaRequired: boolean;
  imageBase64: string | null;
  mimeType: string | null;
  expiresAt: string;
}

export interface OperationResult<T> {
  isValid: boolean;
  value?: T;
  errorCode?: DianErrorCode;
  errorMessage?: string;
}

/**
 * Exact BigInt-scaled decimal arithmetic (no IEEE-754 binary float arithmetic).
 */
export function parseDecimalScaled(value: string, scale = 6): bigint {
  const trimmed = value.trim();
  const match = /^(-?)([0-9]+)(?:\.([0-9]+))?$/.exec(trimmed);
  if (!match) {
    throw new DianError("invalid_input", `Invalid decimal string: ${value}`);
  }
  const negative = match[1] === "-";
  const intPart = match[2];
  const fracPart = (match[3] ?? "").slice(0, scale).padEnd(scale, "0");
  const raw = BigInt(intPart + fracPart);
  return negative ? -raw : raw;
}

export function formatDecimalScaled(scaled: bigint, decimals = 2, internalScale = 6): string {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const divisor = 10n ** BigInt(internalScale - decimals);
  const half = divisor / 2n;
  const rounded = (abs + half) / divisor;
  const factor = 10n ** BigInt(decimals);
  const intPart = rounded / factor;
  const fracPart = (rounded % factor).toString().padStart(decimals, "0");
  return `${negative ? "-" : ""}${intPart.toString()}.${fracPart}`;
}

export function sumDecimalStrings(values: readonly string[], decimals = 2): string {
  let total = 0n;
  for (const val of values) {
    total += parseDecimalScaled(val, 6);
  }
  return formatDecimalScaled(total, decimals, 6);
}

export function normalizeDecimal2(value: string): string {
  return formatDecimalScaled(parseDecimalScaled(value, 6), 2, 6);
}
