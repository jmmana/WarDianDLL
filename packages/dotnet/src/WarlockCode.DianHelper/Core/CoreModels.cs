#nullable enable
using System;
using System.Collections.Generic;
using System.Globalization;

namespace WarlockCode.DianHelper.Core;

public enum DianDocumentType
{
    Invoice,
    CreditNote,
    DebitNote
}

public enum DianEnvironment
{
    Production = 1,
    Habilitation = 2
}

public static class DianErrorCodes
{
    public const string InvalidNit = "invalid_nit";
    public const string InvalidDv = "invalid_dv";
    public const string DvMismatch = "dv_mismatch";
    public const string InvalidQr = "invalid_qr";
    public const string UntrustedQrHost = "untrusted_qr_host";
    public const string InvalidInput = "invalid_input";
    public const string HashMismatch = "hash_mismatch";
    public const string InvalidXml = "invalid_xml";
    public const string UnsupportedDocumentType = "unsupported_document_type";
    public const string MissingRequiredNode = "missing_required_node";
    public const string CatalogUnknown = "catalog_unknown";
    public const string CodeUnknown = "code_unknown";
    public const string SignatureMissing = "signature_missing";
    public const string SignatureInvalid = "signature_invalid";
    public const string CertificateExpired = "certificate_expired";
    public const string UnsupportedAlgorithm = "unsupported_algorithm";
    public const string SessionExpired = "session_expired";
    public const string CaptchaRejected = "captcha_rejected";
    public const string PortalUnavailable = "portal_unavailable";
    public const string DocumentNotFound = "document_not_found";
    public const string InvalidZip = "invalid_zip";
}

public sealed class DianException : Exception
{
    public string ErrorCode { get; }

    public DianException(string errorCode, string message) : base(message)
    {
        ErrorCode = errorCode;
    }
}

public sealed class DianSupplier
{
    public string? Nit { get; set; }
    public string? Dv { get; set; }
    public string? RegistrationName { get; set; }
    public string? CommercialName { get; set; }
    public List<string> TaxLevelCodes { get; set; } = new List<string>();
    public string? City { get; set; }
    public string? Department { get; set; }
    public string? CountryCode { get; set; }
    public string? Email { get; set; }
}

public sealed class DianCustomer
{
    public string? IdentificationType { get; set; }
    public string? IdentificationNumber { get; set; }
    public string? Dv { get; set; }
    public string? RegistrationName { get; set; }
    public string? Email { get; set; }
}

public sealed class DianTotals
{
    public decimal LineExtensionAmount { get; set; }
    public decimal TaxExclusiveAmount { get; set; }
    public decimal TaxInclusiveAmount { get; set; }
    public decimal AllowanceTotalAmount { get; set; }
    public decimal ChargeTotalAmount { get; set; }
    public decimal PayableAmount { get; set; }
}

public sealed class DianTaxEntry
{
    public string Code { get; set; } = "";
    public string? Name { get; set; }
    public decimal TaxableAmount { get; set; }
    public decimal Percent { get; set; }
    public decimal TaxAmount { get; set; }
}

public sealed class DianPayment
{
    public string? PaymentMeansId { get; set; }
    public string? PaymentMeansCode { get; set; }
    public string? PaymentDueDate { get; set; }
}

public sealed class DianLineItem
{
    public int LineNumber { get; set; }
    public string? Code { get; set; }
    public string? Description { get; set; }
    public decimal Quantity { get; set; }
    public string? UnitCode { get; set; }
    public decimal UnitPrice { get; set; }
    public decimal LineTotal { get; set; }
    public List<DianTaxEntry> Taxes { get; set; } = new List<DianTaxEntry>();
}

public sealed class DianValidation
{
    public bool Validated { get; set; }
    public string? ResponseCode { get; set; }
    public string? StatusDescription { get; set; }
    public string? ValidationDate { get; set; }
}

public sealed class DianDocument
{
    public DianDocumentType DocumentType { get; set; }
    public bool IsAttachedDocument { get; set; }
    public string Number { get; set; } = "";
    public string? Prefix { get; set; }
    public string? Consecutive { get; set; }
    public string? Cufe { get; set; }
    public string? IssueDate { get; set; }
    public string? IssueTime { get; set; }
    public string? DueDate { get; set; }
    public string? Currency { get; set; }
    public DianEnvironment? Environment { get; set; }
    public DianSupplier Supplier { get; set; } = new DianSupplier();
    public DianCustomer Customer { get; set; } = new DianCustomer();
    public DianTotals Totals { get; set; } = new DianTotals();
    public List<DianTaxEntry> Taxes { get; set; } = new List<DianTaxEntry>();
    public List<DianTaxEntry> Withholdings { get; set; } = new List<DianTaxEntry>();
    public DianPayment? Payment { get; set; }
    public List<DianLineItem> Items { get; set; } = new List<DianLineItem>();
    public DianValidation? DianValidation { get; set; }
}

public sealed class CaptchaChallenge
{
    public string SessionToken { get; set; } = "";
    public bool CaptchaRequired { get; set; }
    public string? ImageBase64 { get; set; }
    public string? MimeType { get; set; }
    public string ExpiresAt { get; set; } = "";
}

internal static class DecimalFormatting
{
    public static decimal ParseInvariant(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return 0m;
        }
        return decimal.Parse(raw!.Trim(), NumberStyles.Number, CultureInfo.InvariantCulture);
    }

    public static string Format2(decimal value) =>
        decimal.Round(value, 2, MidpointRounding.AwayFromZero).ToString("0.00", CultureInfo.InvariantCulture);
}
