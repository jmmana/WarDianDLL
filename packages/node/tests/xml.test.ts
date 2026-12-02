import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  extractPaymentAndRefs,
  extractTaxesBreakdown,
  parseDianXml,
  validateXmlStructure,
} from "../src/xml/index.js";

const expectedSpec = JSON.parse(
  readFileSync(new URL("../../../spec/contracts/xml-expected.json", import.meta.url), "utf8"),
) as {
  fixtures: Array<{
    file: string;
    structure: { isValid: boolean; documentType: string | null; errorCode: string | null };
    document?: Record<string, any>;
    taxBreakdown?: Record<string, any>;
    paymentAndRefs?: Record<string, any>;
  }>;
};

function readFixture(file: string): string {
  return readFileSync(new URL(`../../../spec/fixtures/xml/${file}`, import.meta.url), "utf8");
}

test.each(expectedSpec.fixtures)("XML fixture: $file", (entry) => {
  const xml = readFixture(entry.file);
  const structure = validateXmlStructure(xml);
  expect(structure.isValid).toBe(entry.structure.isValid);
  expect(structure.documentType).toBe(entry.structure.documentType);
  expect(structure.errorCode).toBe(entry.structure.errorCode);

  if (entry.structure.isValid && entry.document) {
    const doc = parseDianXml(xml);
    expect(doc.documentType).toBe(entry.document.documentType);
    if (entry.document.isAttachedDocument !== undefined) {
      expect(doc.isAttachedDocument).toBe(entry.document.isAttachedDocument);
    }
    expect(doc.number).toBe(entry.document.number);
    if (entry.document.currency) expect(doc.currency).toBe(entry.document.currency);
    if (entry.document.environment) expect(doc.environment).toBe(entry.document.environment);
    if (entry.document.totals?.payableAmount) {
      expect(doc.totals.payableAmount).toBe(entry.document.totals.payableAmount);
    }
    if (entry.document.dianValidation !== undefined) {
      expect(doc.dianValidation).toEqual(entry.document.dianValidation);
    }

    if (entry.taxBreakdown) {
      const tb = extractTaxesBreakdown(doc);
      expect(tb.totalTaxesAmount).toBe(entry.taxBreakdown.totalTaxesAmount);
      expect(tb.totalWithholdingsAmount).toBe(entry.taxBreakdown.totalWithholdingsAmount);
      expect(tb.reconciled).toBe(entry.taxBreakdown.reconciled);
    }

    if (entry.paymentAndRefs) {
      const pr = extractPaymentAndRefs(xml);
      expect(pr.paymentType).toBe(entry.paymentAndRefs.paymentType);
      expect(pr.paymentMeansId).toBe(entry.paymentAndRefs.paymentMeansId);
      expect(pr.paymentMeansCode).toBe(entry.paymentAndRefs.paymentMeansCode);
      if (entry.paymentAndRefs.billingReferencesCount !== undefined) {
        expect(pr.billingReferences.length).toBe(entry.paymentAndRefs.billingReferencesCount);
      }
      if (entry.paymentAndRefs.orderReferences) {
        expect(pr.orderReferences.map((r) => r.id)).toEqual(entry.paymentAndRefs.orderReferences);
      }
      if (entry.paymentAndRefs.despatchReferences) {
        expect(pr.despatchReferences.map((r) => r.id)).toEqual(entry.paymentAndRefs.despatchReferences);
      }
    }
  }
});
