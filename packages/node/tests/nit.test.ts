import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { normalizeNit, validateNit } from "../src/index.js";

const cases = JSON.parse(readFileSync(new URL("../../../spec/contracts/nit-cases.json", import.meta.url), "utf8")) as Array<{
  nit: string; dv: number | null; valid: boolean; expectedDv: number | null; clean: string | null; error: string | null;
}>;

test.each(cases)("validates $nit with DV $dv", (entry) => {
  const result = validateNit(entry.nit, entry.dv ?? undefined);
  expect(result.isValid).toBe(entry.valid);
  expect(result.expectedDv ?? null).toBe(entry.expectedDv);
  expect(result.cleanNit ?? null).toBe(entry.clean);
  expect(result.errorCode ?? null).toBe(entry.error);
});

test("formats NIT and preserves leading zeros", () => {
  expect(normalizeNit("000123", "thousandsFormatted")).toBe("000.123-8");
});
