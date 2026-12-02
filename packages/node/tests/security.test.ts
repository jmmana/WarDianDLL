import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { verifyOfficialSigningCertificates } from "../src/security/index.js";

const signatureCases = JSON.parse(
  readFileSync(new URL("../../../spec/contracts/signature-cases.json", import.meta.url), "utf8"),
) as Array<{
  id: string;
  file: string;
  isValid: boolean;
  errorCode: string | null;
}>;

test.each(signatureCases)("Signature fixture: $id", (entry) => {
  const xml = readFileSync(new URL(`../../../spec/fixtures/signed/${entry.file}`, import.meta.url), "utf8");
  const res = verifyOfficialSigningCertificates(xml);
  expect(res.isValid).toBe(entry.isValid);
  expect(res.errorCode).toBe(entry.errorCode);
});
