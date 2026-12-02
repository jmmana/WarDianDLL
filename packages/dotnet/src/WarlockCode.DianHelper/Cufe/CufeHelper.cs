#nullable enable
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using WarlockCode.DianHelper.Core;

namespace WarlockCode.DianHelper.Cufe;

public sealed class QrData
{
    public bool IsValid { get; set; }
    public string? NumFac { get; set; }
    public string? FecFac { get; set; }
    public string? HorFac { get; set; }
    public string? NitFac { get; set; }
    public string? DocAdq { get; set; }
    public decimal? ValFac { get; set; }
    public decimal? ValIva { get; set; }
    public decimal? ValOtroIm { get; set; }
    public decimal? ValTolFac { get; set; }
    public string? Cufe { get; set; }
    public string? VerificationUrl { get; set; }
    public string? ErrorCode { get; set; }
    public string? ErrorMessage { get; set; }
}

public enum CufeDocumentType
{
    Invoice,
    CreditNote,
    DebitNote,
    Event
}

public sealed class CufeTaxAmount
{
    public string Code { get; set; } = "";
    public decimal Amount { get; set; }
}

public sealed class CufeVerificationInput
{
    public CufeDocumentType DocumentType { get; set; } = CufeDocumentType.Invoice;
    public string Environment { get; set; } = "1";
    public string Number { get; set; } = "";
    public string IssueDate { get; set; } = "";
    public string IssueTime { get; set; } = "";
    public decimal SubtotalAmount { get; set; }
    public List<CufeTaxAmount> Taxes { get; set; } = new List<CufeTaxAmount>();
    public decimal TotalAmount { get; set; }
    public string SupplierNit { get; set; } = "";
    public string CustomerId { get; set; } = "";
    public string SecretKey { get; set; } = "";
}

public sealed class CufeVerificationResult
{
    public bool IsValid { get; set; }
    public string? ComputedHash { get; set; }
    public string Algorithm { get; set; } = "SHA-384";
    public string? CanonicalString { get; set; }
    public string? ErrorCode { get; set; }
    public string? ErrorMessage { get; set; }
}

public static class CufeHelper
{
    private static readonly HashSet<string> TrustedHosts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "catalogo-vpfe.dian.gov.co",
        "catalogo-vpfe-hab.dian.gov.co"
    };

    public static string BuildVerificationUrl(string cufe) =>
        "https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=" + Uri.EscapeDataString((cufe ?? "").Trim());

    public static QrData ParseQrUrl(string qrString)
    {
        if (string.IsNullOrWhiteSpace(qrString))
        {
            return new QrData { IsValid = false, ErrorCode = DianErrorCodes.InvalidQr, ErrorMessage = "QR payload must be non-empty." };
        }

        var trimmed = qrString.Trim();
        var fields = new Dictionary<string, string>(StringComparer.Ordinal);
        var duplicate = false;
        var trustedHost = true;

        if (trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var uri))
            {
                return new QrData { IsValid = false, ErrorCode = DianErrorCodes.InvalidQr, ErrorMessage = "Malformed QR URL." };
            }
            trustedHost = uri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase) && TrustedHosts.Contains(uri.Host);
            var query = uri.Query.TrimStart('?');
            if (!string.IsNullOrEmpty(query))
            {
                foreach (var pair in query.Split('&'))
                {
                    if (string.IsNullOrEmpty(pair)) continue;
                    var eq = pair.IndexOf('=');
                    var key = Uri.UnescapeDataString((eq >= 0 ? pair.Substring(0, eq) : pair).Replace('+', ' ')).Trim();
                    var val = Uri.UnescapeDataString((eq >= 0 ? pair.Substring(eq + 1) : "").Replace('+', ' ')).Trim();
                    if (fields.ContainsKey(key)) duplicate = true;
                    fields[key] = val;
                }
            }
        }
        else
        {
            foreach (var rawLine in trimmed.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries))
            {
                var idx = rawLine.IndexOf(':');
                if (idx <= 0) continue;
                var key = rawLine.Substring(0, idx).Trim();
                var val = rawLine.Substring(idx + 1).Trim();
                if (key.Equals("URL", StringComparison.OrdinalIgnoreCase))
                {
                    trustedHost = Uri.TryCreate(val, UriKind.Absolute, out var u) &&
                                  u.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase) &&
                                  TrustedHosts.Contains(u.Host);
                    continue;
                }
                if (fields.ContainsKey(key)) duplicate = true;
                fields[key] = val;
            }
        }

        if (duplicate)
        {
            return new QrData { IsValid = false, ErrorCode = DianErrorCodes.InvalidQr, ErrorMessage = "Duplicate parameter in QR payload." };
        }

        fields.TryGetValue("NumFac", out var numFac);
        fields.TryGetValue("FecFac", out var fecFac);
        fields.TryGetValue("HorFac", out var horFac);
        fields.TryGetValue("NitFac", out var nitFac);
        fields.TryGetValue("DocAdq", out var docAdq);
        fields.TryGetValue("ValFac", out var valFacRaw);
        fields.TryGetValue("ValIva", out var valIvaRaw);
        fields.TryGetValue("ValOtroIm", out var valOtroRaw);
        fields.TryGetValue("ValTolFac", out var valTolRaw);
        var cufe = fields.TryGetValue("CUFE", out var c1) ? c1 :
                   fields.TryGetValue("CUDE", out var c2) ? c2 :
                   fields.TryGetValue("documentkey", out var c3) ? c3 : null;

        var valFacOk = decimal.TryParse(valFacRaw, NumberStyles.Number, CultureInfo.InvariantCulture, out var valFac);
        var valIvaOk = decimal.TryParse(valIvaRaw, NumberStyles.Number, CultureInfo.InvariantCulture, out var valIva);
        var valOtroOk = decimal.TryParse(valOtroRaw, NumberStyles.Number, CultureInfo.InvariantCulture, out var valOtro);
        var valTolOk = decimal.TryParse(valTolRaw, NumberStyles.Number, CultureInfo.InvariantCulture, out var valTol);

        var result = new QrData
        {
            NumFac = string.IsNullOrEmpty(numFac) ? null : numFac,
            FecFac = string.IsNullOrEmpty(fecFac) ? null : fecFac,
            HorFac = string.IsNullOrEmpty(horFac) ? null : horFac,
            NitFac = string.IsNullOrEmpty(nitFac) ? null : nitFac,
            DocAdq = string.IsNullOrEmpty(docAdq) ? null : docAdq,
            ValFac = valFacOk ? valFac : (decimal?)null,
            ValIva = valIvaOk ? valIva : (decimal?)null,
            ValOtroIm = valOtroOk ? valOtro : (decimal?)null,
            ValTolFac = valTolOk ? valTol : (decimal?)null,
            Cufe = string.IsNullOrEmpty(cufe) ? null : cufe
        };

        if (!trustedHost)
        {
            result.IsValid = false;
            result.ErrorCode = DianErrorCodes.UntrustedQrHost;
            result.ErrorMessage = "QR URL must use HTTPS on an official DIAN host.";
            return result;
        }

        if (result.NumFac == null || result.FecFac == null || result.HorFac == null ||
            result.NitFac == null || result.DocAdq == null || result.Cufe == null ||
            !valFacOk || !valIvaOk || !valOtroOk || !valTolOk)
        {
            result.IsValid = false;
            result.ErrorCode = DianErrorCodes.InvalidQr;
            result.ErrorMessage = "QR payload is missing required DIAN fields.";
            return result;
        }

        result.IsValid = true;
        result.VerificationUrl = BuildVerificationUrl(result.Cufe);
        return result;
    }

    public static string BuildCanonicalString(CufeVerificationInput input)
    {
        decimal GetTax(string code) =>
            input.Taxes.FirstOrDefault(t => string.Equals(t.Code?.Trim(), code, StringComparison.Ordinal))?.Amount ?? 0m;

        return string.Concat(
            input.Number.Trim(),
            input.IssueDate.Trim(),
            input.IssueTime.Trim(),
            DecimalFormatting.Format2(input.SubtotalAmount),
            "01", DecimalFormatting.Format2(GetTax("01")),
            "04", DecimalFormatting.Format2(GetTax("04")),
            "03", DecimalFormatting.Format2(GetTax("03")),
            DecimalFormatting.Format2(input.TotalAmount),
            input.SupplierNit.Trim(),
            input.CustomerId.Trim(),
            input.SecretKey.Trim(),
            input.Environment.Trim()
        );
    }

    public static CufeVerificationResult VerifyCufeOrCude(
        CufeVerificationInput input,
        string expectedHash,
        bool debug = false)
    {
        if (input == null ||
            string.IsNullOrWhiteSpace(input.Number) ||
            string.IsNullOrWhiteSpace(input.IssueDate) ||
            string.IsNullOrWhiteSpace(input.IssueTime) ||
            string.IsNullOrWhiteSpace(input.SupplierNit) ||
            string.IsNullOrWhiteSpace(input.CustomerId) ||
            string.IsNullOrWhiteSpace(input.SecretKey) ||
            (input.Environment != "1" && input.Environment != "2"))
        {
            return new CufeVerificationResult
            {
                IsValid = false,
                ErrorCode = DianErrorCodes.InvalidInput,
                ErrorMessage = "Missing or invalid CUFE/CUDE input fields."
            };
        }

        if (string.IsNullOrWhiteSpace(expectedHash) || !Regex.IsMatch(expectedHash.Trim(), @"\A[0-9a-fA-F]{96}\z"))
        {
            return new CufeVerificationResult
            {
                IsValid = false,
                ErrorCode = DianErrorCodes.InvalidInput,
                ErrorMessage = "Expected hash must be a 96-character SHA-384 hex string."
            };
        }

        var canonical = BuildCanonicalString(input);
        using var sha = SHA384.Create();
        var digest = sha.ComputeHash(Encoding.UTF8.GetBytes(canonical));
        var sb = new StringBuilder(digest.Length * 2);
        foreach (var b in digest) sb.Append(b.ToString("x2", CultureInfo.InvariantCulture));
        var computed = sb.ToString();
        var expectedLower = expectedHash.Trim().ToLowerInvariant();

        var diff = 0;
        for (var i = 0; i < computed.Length; i++) diff |= computed[i] ^ expectedLower[i];
        var isValid = diff == 0;

        return new CufeVerificationResult
        {
            IsValid = isValid,
            ComputedHash = computed,
            Algorithm = "SHA-384",
            CanonicalString = debug ? canonical : null,
            ErrorCode = isValid ? null : DianErrorCodes.HashMismatch,
            ErrorMessage = isValid ? null : "Computed SHA-384 hash does not match expectedHash."
        };
    }
}
