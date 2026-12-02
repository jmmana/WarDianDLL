import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { buildVerificationUrl, parseQrUrl, verifyCufeOrCude, type CufeVerificationInput } from "../src/cufe/index.js";

const qrCases = JSON.parse(
  readFileSync(new URL("../../../spec/contracts/qr-cases.json", import.meta.url), "utf8"),
) as Array<{
  id: string;
  input: string;
  isValid: boolean;
  errorCode: string | null;
  expected: Record<string, string | null>;
}>;

const cufeCases = JSON.parse(
  readFileSync(new URL("../../../spec/contracts/cufe-cases.json", import.meta.url), "utf8"),
) as Array<{
  id: string;
  input: CufeVerificationInput;
  expectedHash: string;
  expectedValid: boolean;
  expectedAlgorithm: "SHA-384";
  expectedErrorCode: string | null;
  expectedCanonical: string | null;
}>;

test.each(qrCases)("QR case: $id", (entry) => {
  const actual = parseQrUrl(entry.input);
  expect(actual.isValid).toBe(entry.isValid);
  expect(actual.errorCode).toBe(entry.errorCode);
  expect(actual.numFac).toBe(entry.expected.numFac);
  expect(actual.cufe).toBe(entry.expected.cufe);
  expect(actual.valTolFac).toBe(entry.expected.valTolFac);
  expect(actual.verificationUrl).toBe(entry.expected.verificationUrl);
});

test.each(cufeCases)("CUFE/CUDE case: $id", (entry) => {
  const res = verifyCufeOrCude(entry.input, entry.expectedHash, { debug: true });
  expect(res.isValid).toBe(entry.expectedValid);
  expect(res.algorithm).toBe(entry.expectedAlgorithm);
  expect(res.errorCode).toBe(entry.expectedErrorCode);
  if (entry.expectedCanonical !== null) {
    expect(res.canonicalString).toBe(entry.expectedCanonical);
  }
  const resNoDebug = verifyCufeOrCude(entry.input, entry.expectedHash);
  expect(resNoDebug.canonicalString).toBeUndefined();
});

test("buildVerificationUrl formats official DIAN URL", () => {
  expect(buildVerificationUrl("abc123")).toBe(
    "https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=abc123",
  );
});
