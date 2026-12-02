import { createHash, timingSafeEqual } from "node:crypto";
import { normalizeDecimal2, type DianErrorCode } from "../core/index.js";

export interface QrData {
  isValid: boolean;
  numFac: string | null;
  fecFac: string | null;
  horFac: string | null;
  nitFac: string | null;
  docAdq: string | null;
  valFac: string | null;
  valIva: string | null;
  valOtroIm: string | null;
  valTolFac: string | null;
  cufe: string | null;
  verificationUrl: string | null;
  errorCode: DianErrorCode | null;
  errorMessage: string | null;
}

export type CufeDocumentType = "Invoice" | "CreditNote" | "DebitNote" | "Event";

export interface CufeTaxAmount {
  code: string;
  amount: string;
}

export interface CufeVerificationInput {
  documentType: CufeDocumentType;
  environment: "1" | "2";
  number: string;
  issueDate: string;
  issueTime: string;
  subtotalAmount: string;
  taxes: readonly CufeTaxAmount[];
  totalAmount: string;
  supplierNit: string;
  customerId: string;
  secretKey: string;
}

export interface CufeVerificationOptions {
  debug?: boolean;
}

export interface CufeVerificationResult {
  isValid: boolean;
  computedHash: string | null;
  algorithm: "SHA-384";
  canonicalString?: string;
  errorCode: DianErrorCode | null;
  errorMessage: string | null;
}

const TRUSTED_DIAN_HOSTS = new Set([
  "catalogo-vpfe.dian.gov.co",
  "catalogo-vpfe-hab.dian.gov.co",
]);

const DECIMAL_RE = /^[0-9]+(?:\.[0-9]+)?$/;

export function buildVerificationUrl(cufe: string): string {
  return `https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=${encodeURIComponent(cufe.trim())}`;
}

function emptyQr(errorCode: DianErrorCode, errorMessage: string): QrData {
  return {
    isValid: false,
    numFac: null,
    fecFac: null,
    horFac: null,
    nitFac: null,
    docAdq: null,
    valFac: null,
    valIva: null,
    valOtroIm: null,
    valTolFac: null,
    cufe: null,
    verificationUrl: null,
    errorCode,
    errorMessage,
  };
}

function parseKeyMapFromUrl(raw: string): { fields: Map<string, string>; duplicate: boolean; trustedHost: boolean; urlObj: URL } {
  const urlObj = new URL(raw);
  const fields = new Map<string, string>();
  let duplicate = false;
  for (const [k, v] of urlObj.searchParams.entries()) {
    const key = k.trim();
    if (fields.has(key)) {
      duplicate = true;
    }
    fields.set(key, v.trim());
  }
  const trustedHost = urlObj.protocol === "https:" && TRUSTED_DIAN_HOSTS.has(urlObj.hostname.toLowerCase());
  return { fields, duplicate, trustedHost, urlObj };
}

function parseKeyMapFromMultiline(raw: string): { fields: Map<string, string>; duplicate: boolean; trustedHost: boolean } {
  const fields = new Map<string, string>();
  let duplicate = false;
  let trustedHost = true;
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key.toUpperCase() === "URL") {
      try {
        const u = new URL(val);
        trustedHost = u.protocol === "https:" && TRUSTED_DIAN_HOSTS.has(u.hostname.toLowerCase());
      } catch {
        trustedHost = false;
      }
      continue;
    }
    if (fields.has(key)) duplicate = true;
    fields.set(key, val);
  }
  return { fields, duplicate, trustedHost };
}

export function parseQrUrl(qrString: string): QrData {
  if (typeof qrString !== "string" || !qrString.trim()) {
    return emptyQr("invalid_qr", "QR payload must be a non-empty string.");
  }
  const trimmed = qrString.trim();
  const isUrl = /^https?:\/\//i.test(trimmed);

  let fields: Map<string, string>;
  let duplicate = false;
  let trustedHost = false;

  if (isUrl) {
    try {
      const parsed = parseKeyMapFromUrl(trimmed);
      fields = parsed.fields;
      duplicate = parsed.duplicate;
      trustedHost = parsed.trustedHost;
    } catch {
      return emptyQr("invalid_qr", "Malformed QR URL.");
    }
  } else {
    const parsed = parseKeyMapFromMultiline(trimmed);
    fields = parsed.fields;
    duplicate = parsed.duplicate;
    trustedHost = parsed.trustedHost;
  }

  if (duplicate) {
    return emptyQr("invalid_qr", "Duplicate parameter detected in QR payload.");
  }

  const numFac = fields.get("NumFac") ?? null;
  const fecFac = fields.get("FecFac") ?? null;
  const horFac = fields.get("HorFac") ?? null;
  const nitFac = fields.get("NitFac") ?? null;
  const docAdq = fields.get("DocAdq") ?? null;
  const valFac = fields.get("ValFac") ?? null;
  const valIva = fields.get("ValIva") ?? null;
  const valOtroIm = fields.get("ValOtroIm") ?? null;
  const valTolFac = fields.get("ValTolFac") ?? null;
  const cufe = fields.get("CUFE") ?? fields.get("CUDE") ?? fields.get("documentkey") ?? null;

  const required = [numFac, fecFac, horFac, nitFac, docAdq, valFac, valIva, valOtroIm, valTolFac, cufe];
  const hasAllRequired = required.every((v) => v !== null && v.length > 0);
  const amountsValid = [valFac, valIva, valOtroIm, valTolFac].every((v) => v !== null && DECIMAL_RE.test(v));

  if (!trustedHost) {
    return {
      isValid: false,
      numFac,
      fecFac,
      horFac,
      nitFac,
      docAdq,
      valFac,
      valIva,
      valOtroIm,
      valTolFac,
      cufe,
      verificationUrl: null,
      errorCode: "untrusted_qr_host",
      errorMessage: "QR URL must use HTTPS on an official DIAN domain.",
    };
  }

  if (!hasAllRequired || !amountsValid || !cufe) {
    return {
      isValid: false,
      numFac,
      fecFac,
      horFac,
      nitFac,
      docAdq,
      valFac,
      valIva,
      valOtroIm,
      valTolFac,
      cufe,
      verificationUrl: null,
      errorCode: "invalid_qr",
      errorMessage: "QR payload is missing required DIAN fields or has invalid decimal amounts.",
    };
  }

  return {
    isValid: true,
    numFac,
    fecFac,
    horFac,
    nitFac,
    docAdq,
    valFac: normalizeDecimal2(valFac!),
    valIva: normalizeDecimal2(valIva!),
    valOtroIm: normalizeDecimal2(valOtroIm!),
    valTolFac: normalizeDecimal2(valTolFac!),
    cufe,
    verificationUrl: buildVerificationUrl(cufe),
    errorCode: null,
    errorMessage: null,
  };
}

function getTaxSlot(taxes: readonly CufeTaxAmount[], code: string): string {
  const hit = taxes.find((t) => t.code.trim() === code);
  return hit ? normalizeDecimal2(hit.amount) : "0.00";
}

export function buildCufeCanonicalString(input: CufeVerificationInput): string {
  const valFac = normalizeDecimal2(input.subtotalAmount);
  const valIva = getTaxSlot(input.taxes, "01");
  const valInc = getTaxSlot(input.taxes, "04");
  const valIca = getTaxSlot(input.taxes, "03");
  const valTot = normalizeDecimal2(input.totalAmount);

  return (
    input.number.trim() +
    input.issueDate.trim() +
    input.issueTime.trim() +
    valFac +
    "01" +
    valIva +
    "04" +
    valInc +
    "03" +
    valIca +
    valTot +
    input.supplierNit.trim() +
    input.customerId.trim() +
    input.secretKey.trim() +
    input.environment
  );
}

export function verifyCufeOrCude(
  input: CufeVerificationInput,
  expectedHash: string,
  options: CufeVerificationOptions = {},
): CufeVerificationResult {
  if (
    !input ||
    !input.number?.trim() ||
    !input.issueDate?.trim() ||
    !input.issueTime?.trim() ||
    !input.supplierNit?.trim() ||
    !input.customerId?.trim() ||
    !input.secretKey?.trim() ||
    (input.environment !== "1" && input.environment !== "2")
  ) {
    return {
      isValid: false,
      computedHash: null,
      algorithm: "SHA-384",
      errorCode: "invalid_input",
      errorMessage: "Missing or invalid CUFE/CUDE input fields.",
    };
  }

  if (typeof expectedHash !== "string" || !/^[0-9a-fA-F]{96}$/.test(expectedHash.trim())) {
    return {
      isValid: false,
      computedHash: null,
      algorithm: "SHA-384",
      errorCode: "invalid_input",
      errorMessage: "Expected hash must be a 96-character SHA-384 hex string.",
    };
  }

  let canonical: string;
  try {
    canonical = buildCufeCanonicalString(input);
  } catch {
    return {
      isValid: false,
      computedHash: null,
      algorithm: "SHA-384",
      errorCode: "invalid_input",
      errorMessage: "Invalid monetary decimal format in CUFE/CUDE input.",
    };
  }

  const computedHash = createHash("sha384").update(canonical, "utf8").digest("hex");
  const expectedLower = expectedHash.trim().toLowerCase();
  const isValid = timingSafeEqual(Buffer.from(computedHash, "ascii"), Buffer.from(expectedLower, "ascii"));

  return {
    isValid,
    computedHash,
    algorithm: "SHA-384",
    ...(options.debug ? { canonicalString: canonical } : {}),
    errorCode: isValid ? null : "hash_mismatch",
    errorMessage: isValid ? null : "Computed SHA-384 hash does not match expectedHash.",
  };
}
