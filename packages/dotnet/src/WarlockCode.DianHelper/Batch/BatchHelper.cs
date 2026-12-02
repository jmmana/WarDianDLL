#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using WarlockCode.DianHelper.Core;
using WarlockCode.DianHelper.Cufe;
using WarlockCode.DianHelper.Nit;
using WarlockCode.DianHelper.Security;
using WarlockCode.DianHelper.Xml;

namespace WarlockCode.DianHelper.Batch;

public sealed class BatchInputItem
{
    public string Name { get; set; } = "";
    public string? XmlContent { get; set; }
    public string? FilePath { get; set; }
    public string? ZipPath { get; set; }
    public byte[]? ZipBytes { get; set; }

    public static BatchInputItem FromXml(string xml, string name = "") => new BatchInputItem { Name = name, XmlContent = xml };
    public static BatchInputItem FromFile(string path) => new BatchInputItem { Name = Path.GetFileName(path), FilePath = path };
    public static BatchInputItem FromZipFile(string path) => new BatchInputItem { Name = Path.GetFileName(path), ZipPath = path };
}

public sealed class BatchValidationOptions
{
    public int MaxDocuments { get; set; } = 100;
    public long MaxEntryBytes { get; set; } = 10 * 1024 * 1024;
    public long MaxTotalUncompressedBytes { get; set; } = 50 * 1024 * 1024;
    public double MaxCompressionRatio { get; set; } = 100.0;
    public bool VerifyNit { get; set; } = true;
    public bool VerifyTaxes { get; set; } = true;
    public bool VerifySignature { get; set; }
    public string? CufeSecretKey { get; set; }
}

public sealed class BatchDocumentResult
{
    public string Name { get; set; } = "";
    public bool IsValid { get; set; }
    public string? DocumentType { get; set; }
    public string? Number { get; set; }
    public decimal PayableAmount { get; set; }
    public decimal TaxAmount { get; set; }
    public string? ErrorCode { get; set; }
    public string? ErrorMessage { get; set; }
    public List<string> Warnings { get; set; } = new List<string>();
}

public sealed class BatchReport
{
    public int TotalDocuments { get; set; }
    public int ValidDocuments { get; set; }
    public int InvalidDocuments { get; set; }
    public decimal AggregatePayableAmount { get; set; }
    public decimal AggregateTaxAmount { get; set; }
    public Dictionary<string, int> ErrorCounts { get; set; } = new Dictionary<string, int>();
    public List<BatchDocumentResult> Documents { get; set; } = new List<BatchDocumentResult>();
}

public static class BatchHelper
{
    private static bool IsUnsafeZipPath(string fullName)
    {
        if (string.IsNullOrEmpty(fullName) || fullName.StartsWith("/") || fullName.StartsWith("\\")) return true;
        if (fullName.Length >= 2 && fullName[1] == ':') return true;
        return fullName.Split(new[] { '/', '\\' }, StringSplitOptions.RemoveEmptyEntries).Any(p => p == "..");
    }

    private static BatchDocumentResult ValidateSingle(string name, string xml, BatchValidationOptions options)
    {
        var structure = DianXmlHelper.ValidateXmlStructure(xml);
        if (!structure.IsValid)
        {
            return new BatchDocumentResult
            {
                Name = name,
                IsValid = false,
                DocumentType = structure.DocumentType?.ToString(),
                ErrorCode = structure.ErrorCode,
                ErrorMessage = structure.ErrorMessage
            };
        }

        var doc = DianXmlHelper.ParseDianXml(xml);
        var tb = DianXmlHelper.ExtractTaxesBreakdown(doc);
        var warnings = options.VerifyTaxes ? tb.Warnings : new List<string>();

        if (options.VerifyNit && !string.IsNullOrEmpty(doc.Supplier.Nit))
        {
            int? dv = int.TryParse(doc.Supplier.Dv, out var parsedDv) ? parsedDv : (int?)null;
            var nitRes = NitHelper.ValidateNit(doc.Supplier.Nit!, dv);
            if (!nitRes.IsValid)
            {
                return new BatchDocumentResult
                {
                    Name = name,
                    IsValid = false,
                    DocumentType = doc.DocumentType.ToString(),
                    Number = doc.Number,
                    PayableAmount = doc.Totals.PayableAmount,
                    TaxAmount = tb.TotalTaxesAmount,
                    ErrorCode = nitRes.ErrorCode,
                    ErrorMessage = nitRes.ErrorMessage,
                    Warnings = warnings
                };
            }
        }

        if (!string.IsNullOrEmpty(options.CufeSecretKey) && !string.IsNullOrEmpty(doc.Cufe))
        {
            var cufeRes = CufeHelper.VerifyCufeOrCude(new CufeVerificationInput
            {
                DocumentType = doc.DocumentType == DianDocumentType.CreditNote ? CufeDocumentType.CreditNote :
                               doc.DocumentType == DianDocumentType.DebitNote ? CufeDocumentType.DebitNote : CufeDocumentType.Invoice,
                Environment = doc.Environment == DianEnvironment.Habilitation ? "2" : "1",
                Number = doc.Number,
                IssueDate = doc.IssueDate ?? "",
                IssueTime = doc.IssueTime ?? "",
                SubtotalAmount = doc.Totals.TaxExclusiveAmount,
                Taxes = doc.Taxes.Select(t => new CufeTaxAmount { Code = t.Code, Amount = t.TaxAmount }).ToList(),
                TotalAmount = doc.Totals.PayableAmount,
                SupplierNit = doc.Supplier.Nit ?? "",
                CustomerId = doc.Customer.IdentificationNumber ?? "",
                SecretKey = options.CufeSecretKey!
            }, doc.Cufe!);
            if (!cufeRes.IsValid)
            {
                return new BatchDocumentResult
                {
                    Name = name,
                    IsValid = false,
                    DocumentType = doc.DocumentType.ToString(),
                    Number = doc.Number,
                    PayableAmount = doc.Totals.PayableAmount,
                    TaxAmount = tb.TotalTaxesAmount,
                    ErrorCode = cufeRes.ErrorCode,
                    ErrorMessage = cufeRes.ErrorMessage,
                    Warnings = warnings
                };
            }
        }

        if (options.VerifySignature)
        {
            var sigRes = SignatureHelper.VerifyOfficialSigningCertificates(xml);
            if (!sigRes.IsValid)
            {
                return new BatchDocumentResult
                {
                    Name = name,
                    IsValid = false,
                    DocumentType = doc.DocumentType.ToString(),
                    Number = doc.Number,
                    PayableAmount = doc.Totals.PayableAmount,
                    TaxAmount = tb.TotalTaxesAmount,
                    ErrorCode = sigRes.ErrorCode,
                    ErrorMessage = sigRes.ErrorMessage,
                    Warnings = warnings
                };
            }
        }

        return new BatchDocumentResult
        {
            Name = name,
            IsValid = true,
            DocumentType = doc.DocumentType.ToString(),
            Number = doc.Number,
            PayableAmount = doc.Totals.PayableAmount,
            TaxAmount = tb.TotalTaxesAmount,
            Warnings = warnings
        };
    }

    public static BatchReport BatchValidateInvoices(IEnumerable<BatchInputItem> inputs, BatchValidationOptions? options = null)
    {
        options ??= new BatchValidationOptions();
        var report = new BatchReport();
        var idx = 0;

        void Record(BatchDocumentResult res)
        {
            report.Documents.Add(res);
            if (res.IsValid)
            {
                report.ValidDocuments++;
                report.AggregatePayableAmount += res.PayableAmount;
                report.AggregateTaxAmount += res.TaxAmount;
            }
            else if (res.ErrorCode != null)
            {
                report.ErrorCounts[res.ErrorCode] = report.ErrorCounts.TryGetValue(res.ErrorCode, out var c) ? c + 1 : 1;
            }
        }

        foreach (var item in inputs)
        {
            idx++;
            if (item.XmlContent != null)
            {
                Record(ValidateSingle(string.IsNullOrEmpty(item.Name) ? $"document-{idx}.xml" : item.Name, item.XmlContent, options));
            }
            else if (item.FilePath != null)
            {
                Record(ValidateSingle(Path.GetFileName(item.FilePath), File.ReadAllText(item.FilePath), options));
            }
            else if (item.ZipPath != null || item.ZipBytes != null)
            {
                try
                {
                    var bytes = item.ZipBytes ?? File.ReadAllBytes(item.ZipPath!);
                    using var ms = new MemoryStream(bytes);
                    using var archive = new ZipArchive(ms, ZipArchiveMode.Read);
                    long totalBytes = 0;
                    var extracted = new List<(string name, string xml)>();

                    foreach (var entry in archive.Entries)
                    {
                        if (IsUnsafeZipPath(entry.FullName))
                            throw new DianException(DianErrorCodes.InvalidZip, "Unsafe ZIP entry path.");
                        if (entry.FullName.EndsWith("/", StringComparison.Ordinal)) continue;
                        if (entry.FullName.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
                            throw new DianException(DianErrorCodes.InvalidZip, "Nested ZIPs are prohibited.");
                        if (!entry.FullName.EndsWith(".xml", StringComparison.OrdinalIgnoreCase)) continue;
                        if (extracted.Count + 1 > options.MaxDocuments)
                            throw new DianException(DianErrorCodes.InvalidZip, "ZIP entry count exceeds MaxDocuments.");
                        if (entry.Length > options.MaxEntryBytes)
                            throw new DianException(DianErrorCodes.InvalidZip, "ZIP entry exceeds MaxEntryBytes.");
                        if (entry.CompressedLength > 0 && (double)entry.Length / entry.CompressedLength > options.MaxCompressionRatio)
                            throw new DianException(DianErrorCodes.InvalidZip, "ZIP compression ratio exceeds limit.");
                        totalBytes += entry.Length;
                        if (totalBytes > options.MaxTotalUncompressedBytes)
                            throw new DianException(DianErrorCodes.InvalidZip, "ZIP total uncompressed bytes exceeds limit.");

                        using var es = entry.Open();
                        using var reader = new StreamReader(es);
                        extracted.Add((Path.GetFileName(entry.FullName), reader.ReadToEnd()));
                    }

                    foreach (var (name, xml) in extracted.OrderBy(e => e.name, StringComparer.Ordinal))
                        Record(ValidateSingle(name, xml, options));
                }
                catch (DianException ex)
                {
                    Record(new BatchDocumentResult
                    {
                        Name = item.ZipPath != null ? Path.GetFileName(item.ZipPath) : $"archive-{idx}.zip",
                        IsValid = false,
                        ErrorCode = ex.ErrorCode,
                        ErrorMessage = ex.Message
                    });
                }
            }
        }

        report.TotalDocuments = report.Documents.Count(d => d.ErrorCode != DianErrorCodes.InvalidZip);
        report.InvalidDocuments = report.Documents.Count - report.ValidDocuments;
        return report;
    }
}
