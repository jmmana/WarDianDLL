import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { DianError, parseDecimalScaled, sumDecimalStrings, type DianDocument } from "../src/core/index.js";

const errorCodes = JSON.parse(
  readFileSync(new URL("../../../spec/contracts/error-codes.json", import.meta.url), "utf8"),
) as { codes: Array<{ code: string }> };

test("error-codes registry codes are usable with DianError", () => {
  expect(errorCodes.codes.length).toBeGreaterThanOrEqual(20);
  const err = new DianError("invalid_xml", "Malformed input");
  expect(err.code).toBe("invalid_xml");
  expect(err).toBeInstanceOf(Error);
});

test("BigInt decimal helper sums exact cents without binary float drift", () => {
  expect(sumDecimalStrings(["0.10", "0.20"])).toBe("0.30");
  expect(parseDecimalScaled("1000000.00", 2)).toBe(100000000n);
});

test("DianDocument type matches spec fields", () => {
  const doc: DianDocument = {
    documentType: "Invoice",
    isAttachedDocument: false,
    number: "SETP990000123",
    prefix: "SETP",
    consecutive: "990000123",
    cufe: "abc",
    issueDate: "2026-12-01",
    issueTime: "14:35:10-05:00",
    dueDate: "2026-12-31",
    currency: "COP",
    environment: "Production",
    supplier: {
      nit: "900123456",
      dv: "7",
      registrationName: "WARLOCK CODE S.A.S",
      commercialName: "WarlockCode",
      taxLevelCodes: ["O-13"],
      city: "Medellín",
      department: "Antioquia",
      countryCode: "CO",
      email: "facturacion@warlockcode.com",
    },
    customer: {
      identificationType: "31",
      identificationNumber: "800987654",
      dv: "2",
      registrationName: "CLIENTE EMPRESARIAL S.A.S",
      email: "recepcion@cliente.com",
    },
    totals: {
      lineExtensionAmount: "1000000.00",
      taxExclusiveAmount: "1000000.00",
      taxInclusiveAmount: "1190000.00",
      allowanceTotalAmount: "0.00",
      chargeTotalAmount: "0.00",
      payableAmount: "1190000.00",
    },
    taxes: [],
    withholdings: [],
    payment: null,
    items: [],
    dianValidation: null,
  };
  expect(doc.totals.payableAmount).toBe("1190000.00");
});
