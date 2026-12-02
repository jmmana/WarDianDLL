import { readFileSync } from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import {
  DianError,
  formatDecimalScaled,
  parseDecimalScaled,
  type DianDocument,
  type DianErrorCode,
} from "../core/index.js";
import { verifyCufeOrCude } from "../cufe/index.js";
import { validateNit } from "../nit/index.js";
import { verifyOfficialSigningCertificates } from "../security/index.js";
import { extractTaxesBreakdown, parseDianXml, validateXmlStructure } from "../xml/index.js";

export type BatchInputItem =
  | string
  | { kind: "xml"; name?: string; xml: string }
  | { kind: "file"; path: string }
  | { kind: "zip"; path?: string; data?: Buffer };

export interface BatchValidationOptions {
  maxDocuments?: number;
  maxEntryBytes?: number;
  maxTotalUncompressedBytes?: number;
  maxCompressionRatio?: number;
  verifyNit?: boolean;
  verifyTaxes?: boolean;
  verifySignature?: boolean;
  cufeSecretKey?: string;
}

export interface BatchDocumentResult {
  name: string;
  isValid: boolean;
  documentType: string | null;
  number: string | null;
  payableAmount: string;
  taxAmount: string;
  errorCode: DianErrorCode | null;
  errorMessage: string | null;
  warnings: string[];
}

export interface BatchReport {
  totalDocuments: number;
  validDocuments: number;
  invalidDocuments: number;
  aggregatePayableAmount: string;
  aggregateTaxAmount: string;
  errorCounts: Record<string, number>;
  documents: BatchDocumentResult[];
}

const DEFAULT_MAX_DOCS = 100;
const DEFAULT_MAX_ENTRY = 10 * 1024 * 1024;
const DEFAULT_MAX_TOTAL = 50 * 1024 * 1024;
const DEFAULT_MAX_RATIO = 100;

function isUnsafeZipPath(entryName: string): boolean {
  if (!entryName || entryName.startsWith("/") || entryName.startsWith("\\")) return true;
  if (/^[a-zA-Z]:/.test(entryName)) return true;
  const parts = entryName.split(/[\\/]+/);
  return parts.some((p) => p === "..");
}

function readZipXmlEntries(
  zipBuffer: Buffer,
  options: Required<
    Pick<
      BatchValidationOptions,
      "maxDocuments" | "maxEntryBytes" | "maxTotalUncompressedBytes" | "maxCompressionRatio"
    >
  >,
): Array<{ name: string; xml: string }> {
  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  for (let i = zipBuffer.length - 22; i >= minOffset; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new DianError("invalid_zip", "Invalid ZIP archive: EOCD signature missing.");
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  if (totalEntries > options.maxDocuments * 4) {
    throw new DianError("invalid_zip", "ZIP archive exceeds maximum allowed entry count.");
  }

  let offset = cdOffset;
  let totalUncompressed = 0;
  const extracted: Array<{ name: string; xml: string }> = [];

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (offset + 46 > zipBuffer.length || zipBuffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new DianError("invalid_zip", "Corrupted ZIP central directory.");
    }
    const method = zipBuffer.readUInt16LE(offset + 10);
    const compressedSize = zipBuffer.readUInt32LE(offset + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(offset + 24);
    const nameLen = zipBuffer.readUInt16LE(offset + 28);
    const extraLen = zipBuffer.readUInt16LE(offset + 30);
    const commentLen = zipBuffer.readUInt16LE(offset + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(offset + 42);

    const entryName = zipBuffer.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;

    if (isUnsafeZipPath(entryName)) {
      throw new DianError("invalid_zip", `Unsafe ZIP entry path rejected: ${entryName}`);
    }
    if (entryName.endsWith("/")) continue;
    const lower = entryName.toLowerCase();
    if (lower.endsWith(".zip")) {
      throw new DianError("invalid_zip", "Nested ZIP archives are prohibited.");
    }
    if (!lower.endsWith(".xml")) continue;

    if (extracted.length + 1 > options.maxDocuments) {
      throw new DianError("invalid_zip", "ZIP XML document count exceeds maxDocuments.");
    }
    if (uncompressedSize > options.maxEntryBytes) {
      throw new DianError("invalid_zip", `ZIP entry '${entryName}' exceeds maxEntryBytes.`);
    }
    if (compressedSize > 0 && uncompressedSize / compressedSize > options.maxCompressionRatio) {
      throw new DianError("invalid_zip", `ZIP entry '${entryName}' exceeds maxCompressionRatio.`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > options.maxTotalUncompressedBytes) {
      throw new DianError("invalid_zip", "ZIP total uncompressed size exceeds limit.");
    }

    if (localHeaderOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new DianError("invalid_zip", "Invalid ZIP local file header.");
    }
    const lNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const compressedSlice = zipBuffer.subarray(dataStart, dataStart + compressedSize);

    let data: Buffer;
    if (method === 0) {
      data = compressedSlice;
    } else if (method === 8) {
      data = inflateRawSync(compressedSlice, { maxOutputLength: options.maxEntryBytes });
    } else {
      throw new DianError("invalid_zip", `Unsupported ZIP compression method: ${method}`);
    }

    if (data.length > options.maxEntryBytes) {
      throw new DianError("invalid_zip", `Decompressed ZIP entry '${entryName}' exceeds maxEntryBytes.`);
    }
    if (compressedSize > 0 && data.length / compressedSize > options.maxCompressionRatio) {
      throw new DianError("invalid_zip", `Decompressed ZIP entry '${entryName}' exceeds maxCompressionRatio.`);
    }

    extracted.push({ name: path.posix.basename(entryName.replace(/\\/g, "/")), xml: data.toString("utf8") });
  }

  extracted.sort((a, b) => a.name.localeCompare(b.name));
  return extracted;
}

function validateSingleXml(name: string, xml: string, options: BatchValidationOptions): BatchDocumentResult {
  const structure = validateXmlStructure(xml);
  if (!structure.isValid) {
    return {
      name,
      isValid: false,
      documentType: structure.documentType,
      number: null,
      payableAmount: "0.00",
      taxAmount: "0.00",
      errorCode: structure.errorCode,
      errorMessage: structure.errorMessage,
      warnings: [],
    };
  }

  let doc: DianDocument;
  try {
    doc = parseDianXml(xml);
  } catch (err) {
    const code = err instanceof DianError ? err.code : "invalid_xml";
    const message = err instanceof Error ? err.message : "Failed to parse XML.";
    return {
      name,
      isValid: false,
      documentType: structure.documentType,
      number: null,
      payableAmount: "0.00",
      taxAmount: "0.00",
      errorCode: code,
      errorMessage: message,
      warnings: [],
    };
  }

  const warnings: string[] = [];
  const breakdown = extractTaxesBreakdown(doc);
  if ((options.verifyTaxes ?? true) && !breakdown.reconciled) {
    warnings.push(...breakdown.warnings);
  }

  if ((options.verifyNit ?? true) && doc.supplier.nit) {
    const dvNum = doc.supplier.dv !== null && /^[0-9]$/.test(doc.supplier.dv) ? Number(doc.supplier.dv) : undefined;
    const nitCheck = validateNit(doc.supplier.nit, dvNum);
    if (!nitCheck.isValid) {
      return {
        name,
        isValid: false,
        documentType: doc.documentType,
        number: doc.number,
        payableAmount: doc.totals.payableAmount,
        taxAmount: breakdown.totalTaxesAmount,
        errorCode: nitCheck.errorCode ?? "invalid_nit",
        errorMessage: nitCheck.errorMessage ?? "Supplier NIT validation failed.",
        warnings,
      };
    }
  }

  if (options.cufeSecretKey && doc.cufe && doc.issueDate && doc.issueTime && doc.supplier.nit && doc.customer.identificationNumber) {
    const cufeCheck = verifyCufeOrCude(
      {
        documentType: doc.documentType,
        environment: doc.environment === "Habilitation" ? "2" : "1",
        number: doc.number,
        issueDate: doc.issueDate,
        issueTime: doc.issueTime,
        subtotalAmount: doc.totals.taxExclusiveAmount,
        taxes: doc.taxes.map((t) => ({ code: t.code, amount: t.taxAmount })),
        totalAmount: doc.totals.payableAmount,
        supplierNit: doc.supplier.nit,
        customerId: doc.customer.identificationNumber,
        secretKey: options.cufeSecretKey,
      },
      doc.cufe,
    );
    if (!cufeCheck.isValid) {
      return {
        name,
        isValid: false,
        documentType: doc.documentType,
        number: doc.number,
        payableAmount: doc.totals.payableAmount,
        taxAmount: breakdown.totalTaxesAmount,
        errorCode: cufeCheck.errorCode ?? "hash_mismatch",
        errorMessage: cufeCheck.errorMessage ?? "CUFE/CUDE verification failed.",
        warnings,
      };
    }
  }

  if (options.verifySignature) {
    const sigCheck = verifyOfficialSigningCertificates(xml);
    if (!sigCheck.isValid) {
      return {
        name,
        isValid: false,
        documentType: doc.documentType,
        number: doc.number,
        payableAmount: doc.totals.payableAmount,
        taxAmount: breakdown.totalTaxesAmount,
        errorCode: sigCheck.errorCode ?? "signature_invalid",
        errorMessage: sigCheck.errorMessage ?? "Signature verification failed.",
        warnings,
      };
    }
  }

  return {
    name,
    isValid: true,
    documentType: doc.documentType,
    number: doc.number,
    payableAmount: doc.totals.payableAmount,
    taxAmount: breakdown.totalTaxesAmount,
    errorCode: null,
    errorMessage: null,
    warnings,
  };
}

export function batchValidateInvoices(
  inputs: readonly BatchInputItem[],
  options: BatchValidationOptions = {},
): BatchReport {
  const limits = {
    maxDocuments: options.maxDocuments ?? DEFAULT_MAX_DOCS,
    maxEntryBytes: options.maxEntryBytes ?? DEFAULT_MAX_ENTRY,
    maxTotalUncompressedBytes: options.maxTotalUncompressedBytes ?? DEFAULT_MAX_TOTAL,
    maxCompressionRatio: options.maxCompressionRatio ?? DEFAULT_MAX_RATIO,
  };

  const results: BatchDocumentResult[] = [];
  const errorCounts: Record<string, number> = {};
  let totalPayable = 0n;
  let totalTaxes = 0n;

  const recordResult = (res: BatchDocumentResult): void => {
    results.push(res);
    if (res.isValid) {
      totalPayable += parseDecimalScaled(res.payableAmount, 6);
      totalTaxes += parseDecimalScaled(res.taxAmount, 6);
    } else if (res.errorCode) {
      errorCounts[res.errorCode] = (errorCounts[res.errorCode] ?? 0) + 1;
    }
  };

  for (let i = 0; i < inputs.length; i += 1) {
    const item = inputs[i];
    if (typeof item === "string") {
      recordResult(validateSingleXml(`document-${i + 1}.xml`, item, options));
      continue;
    }
    if (item.kind === "xml") {
      recordResult(validateSingleXml(item.name ?? `document-${i + 1}.xml`, item.xml, options));
      continue;
    }
    if (item.kind === "file") {
      const xml = readFileSync(item.path, "utf8");
      recordResult(validateSingleXml(path.basename(item.path), xml, options));
      continue;
    }
    if (item.kind === "zip") {
      try {
        const buf = item.data ?? (item.path ? readFileSync(item.path) : Buffer.alloc(0));
        const entries = readZipXmlEntries(buf, limits);
        for (const entry of entries) {
          recordResult(validateSingleXml(entry.name, entry.xml, options));
        }
      } catch (err) {
        const code = err instanceof DianError ? err.code : "invalid_zip";
        const message = err instanceof Error ? err.message : "Invalid ZIP archive.";
        recordResult({
          name: item.path ? path.basename(item.path) : `archive-${i + 1}.zip`,
          isValid: false,
          documentType: null,
          number: null,
          payableAmount: "0.00",
          taxAmount: "0.00",
          errorCode: code,
          errorMessage: message,
          warnings: [],
        });
      }
    }
  }

  const validDocuments = results.filter((r) => r.isValid).length;
  return {
    totalDocuments: results.filter((r) => r.errorCode !== "invalid_zip").length,
    validDocuments,
    invalidDocuments: results.length - validDocuments,
    aggregatePayableAmount: formatDecimalScaled(totalPayable, 2, 6),
    aggregateTaxAmount: formatDecimalScaled(totalTaxes, 2, 6),
    errorCounts,
    documents: results,
  };
}
