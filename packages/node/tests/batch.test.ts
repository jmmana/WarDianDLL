import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { batchValidateInvoices } from "../src/batch/index.js";

const batchSpec = JSON.parse(
  readFileSync(new URL("../../../spec/contracts/batch-expected.json", import.meta.url), "utf8"),
) as {
  defaults: {
    maxDocuments: number;
    maxEntryBytes: number;
    maxTotalUncompressedBytes: number;
    maxCompressionRatio: number;
  };
  cases: Array<{
    id: string;
    kind: "xmlList" | "zip";
    files?: string[];
    file?: string;
    expected: {
      totalDocuments: number;
      validDocuments: number;
      invalidDocuments: number;
      aggregatePayableAmount?: string;
      aggregateTaxAmount?: string;
      errorCounts: Record<string, number>;
    };
  }>;
};

test.each(batchSpec.cases)("Batch case: $id", (entry) => {
  const inputs =
    entry.kind === "xmlList"
      ? (entry.files ?? []).map((f) => ({
          kind: "file" as const,
          path: path.resolve(process.cwd(), "../../spec/fixtures/xml", f),
        }))
      : [
          {
            kind: "zip" as const,
            path: path.resolve(process.cwd(), "../../spec/fixtures/batch", entry.file!),
          },
        ];

  const report = batchValidateInvoices(inputs, batchSpec.defaults);
  expect(report.totalDocuments).toBe(entry.expected.totalDocuments);
  expect(report.validDocuments).toBe(entry.expected.validDocuments);
  expect(report.invalidDocuments).toBe(entry.expected.invalidDocuments);
  expect(report.errorCounts).toEqual(entry.expected.errorCounts);
  if (entry.expected.aggregatePayableAmount !== undefined) {
    expect(report.aggregatePayableAmount).toBe(entry.expected.aggregatePayableAmount);
  }
  if (entry.expected.aggregateTaxAmount !== undefined) {
    expect(report.aggregateTaxAmount).toBe(entry.expected.aggregateTaxAmount);
  }
});
