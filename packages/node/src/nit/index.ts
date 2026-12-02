const weights = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
export type NitFormat = "digitsOnly" | "withDvHyphen" | "withDvCompact" | "thousandsFormatted";

export interface NitValidationResult {
  isValid: boolean;
  cleanNit?: string;
  expectedDv?: number;
  providedDv?: number;
  formatted?: string;
  errorCode?: "invalid_nit" | "invalid_dv" | "dv_mismatch";
  errorMessage?: string;
}

function splitNit(nit: string): [string, number | undefined] {
  const compact = nit.replace(/[. \t\r\n]/g, "");
  const match = /^([0-9]{1,15})(?:-([0-9]))?(?![\s\S])/.exec(compact);
  if (!match) {
    throw new RangeError("Expected 1–15 digits and an optional hyphen followed by one digit.");
  }
  return [match[1], match[2] === undefined ? undefined : Number(match[2])];
}

export function calculateVerificationDigit(nit: string): number {
  if (!/^[0-9]{1,15}(?![\s\S])/.test(nit)) {
    throw new RangeError("Expected 1–15 ASCII digits.");
  }
  let sum = 0;
  for (let position = 0; position < nit.length; position += 1) {
    sum += Number(nit[nit.length - position - 1]) * weights[position];
  }
  const remainder = sum % 11;
  return remainder < 2 ? remainder : 11 - remainder;
}

export function validateNit(nit: string, dv?: number): NitValidationResult {
  let digits: string;
  let embedded: number | undefined;
  try {
    [digits, embedded] = splitNit(nit);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { isValid: false, errorCode: "invalid_nit", errorMessage: error.message };
  }
  const expectedDv = calculateVerificationDigit(digits);
  const providedDv = dv ?? embedded;
  const fields = { cleanNit: digits, expectedDv, formatted: digits + "-" + expectedDv };
  if (dv !== undefined && (!Number.isInteger(dv) || dv < 0 || dv > 9)) {
    return { ...fields, isValid: false, errorCode: "invalid_dv", errorMessage: "Expected one digit." };
  }
  if ((embedded !== undefined && embedded !== providedDv) ||
      (providedDv !== undefined && providedDv !== expectedDv)) {
    return { ...fields, providedDv, isValid: false, errorCode: "dv_mismatch",
      errorMessage: "The provided verification digit does not match." };
  }
  return { ...fields, providedDv, isValid: true };
}

export function normalizeNit(nit: string, format: NitFormat = "digitsOnly"): string {
  const [digits] = splitNit(nit);
  if (format === "digitsOnly") return digits;
  const dv = calculateVerificationDigit(digits);
  switch (format) {
    case "withDvHyphen": return digits + "-" + dv;
    case "withDvCompact": return digits + dv;
    case "thousandsFormatted": return digits.replace(/\B(?=(?:[0-9]{3})+$)/g, ".") + "-" + dv;
    default: throw new RangeError("Unknown NIT format.");
  }
}
