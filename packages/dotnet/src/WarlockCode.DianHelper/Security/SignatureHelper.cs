#nullable enable
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Security.Cryptography.Xml;
using System.Xml;
using WarlockCode.DianHelper.Core;
using WarlockCode.DianHelper.Xml;

namespace WarlockCode.DianHelper.Security;

public sealed class ReferenceCheckResult
{
    public string Uri { get; set; } = "";
    public bool DigestValid { get; set; }
}

public sealed class SignatureVerificationOptions
{
    public bool VerifySignatureValue { get; set; } = true;
    public DateTimeOffset? ReferenceDate { get; set; }
    public IReadOnlyList<X509Certificate2>? TrustedCaCertificates { get; set; }
}

public sealed class SignatureVerificationResult
{
    public bool IsValid { get; set; }
    public string? SignerSubject { get; set; }
    public string? SignerIssuer { get; set; }
    public string? SerialNumber { get; set; }
    public string? Thumbprint { get; set; }
    public bool? ChainTrusted { get; set; }
    public List<ReferenceCheckResult> ReferenceResults { get; set; } = new List<ReferenceCheckResult>();
    public string? ErrorCode { get; set; }
    public string? ErrorMessage { get; set; }
}

public static class SignatureHelper
{
    private const string XmlDsigNs = "http://www.w3.org/2000/09/xmldsig#";
    private static readonly HashSet<string> AllowedSigAlgs = new HashSet<string>(StringComparer.Ordinal)
    {
        "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
        "http://www.w3.org/2001/04/xmldsig-more#rsa-sha384",
        "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512"
    };
    private static readonly HashSet<string> AllowedDigestAlgs = new HashSet<string>(StringComparer.Ordinal)
    {
        "http://www.w3.org/2001/04/xmlenc#sha256",
        "http://www.w3.org/2001/04/xmldsig-more#sha384",
        "http://www.w3.org/2001/04/xmlenc#sha512"
    };

    public static SignatureVerificationResult VerifyOfficialSigningCertificates(
        string xmlContent,
        SignatureVerificationOptions? options = null)
    {
        options ??= new SignatureVerificationOptions();
        try
        {
            DianXmlHelper.LoadHardened(xmlContent);
        }
        catch (DianException ex)
        {
            return new SignatureVerificationResult { IsValid = false, ErrorCode = ex.ErrorCode, ErrorMessage = ex.Message };
        }

        var doc = new XmlDocument { PreserveWhitespace = true, XmlResolver = null };
        using (var sr = new StringReader(xmlContent))
        using (var xr = XmlReader.Create(sr, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null }))
        {
            doc.Load(xr);
        }

        var root = doc.DocumentElement;
        if (root == null)
            return new SignatureVerificationResult { IsValid = false, ErrorCode = DianErrorCodes.InvalidXml, ErrorMessage = "Missing root." };

        XmlElement? directSig = null;
        foreach (XmlNode child in root.ChildNodes)
        {
            if (child is XmlElement el && el.LocalName == "Signature" && el.NamespaceURI == XmlDsigNs)
            {
                directSig = el;
                break;
            }
        }

        var allSigs = doc.GetElementsByTagName("Signature", XmlDsigNs);
        if (allSigs.Count == 0)
            return new SignatureVerificationResult { IsValid = false, ErrorCode = DianErrorCodes.SignatureMissing, ErrorMessage = "No ds:Signature found." };

        if (directSig == null)
            return new SignatureVerificationResult { IsValid = false, ErrorCode = DianErrorCodes.SignatureInvalid, ErrorMessage = "Possible XML signature wrapping detected." };

        var signedXml = new SignedXml(doc);
        signedXml.LoadXml(directSig);

        var sigMethod = signedXml.SignedInfo?.SignatureMethod ?? "";
        if (!AllowedSigAlgs.Contains(sigMethod))
            return new SignatureVerificationResult { IsValid = false, ErrorCode = DianErrorCodes.UnsupportedAlgorithm, ErrorMessage = "Unsupported signature algorithm." };

        var cert = signedXml.KeyInfo?.OfType<KeyInfoX509Data>()
            .SelectMany(k => k.Certificates.Cast<X509Certificate2>())
            .FirstOrDefault();

        if (cert == null)
            return new SignatureVerificationResult { IsValid = false, ErrorCode = DianErrorCodes.SignatureInvalid, ErrorMessage = "Missing X509Certificate." };

        var result = new SignatureVerificationResult
        {
            SignerSubject = cert.Subject,
            SignerIssuer = cert.Issuer,
            SerialNumber = cert.SerialNumber,
            Thumbprint = cert.Thumbprint
        };

        var issueDateEl = root.GetElementsByTagName("IssueDate", DianXmlHelper.CbcNs).Cast<XmlElement>().FirstOrDefault();
        var checkDate = options.ReferenceDate ??
                        (issueDateEl != null && DateTimeOffset.TryParseExact(issueDateEl.InnerText.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var parsed)
                            ? parsed.AddHours(12)
                            : DateTimeOffset.UtcNow);

        if (checkDate.UtcDateTime < cert.NotBefore.ToUniversalTime() || checkDate.UtcDateTime > cert.NotAfter.ToUniversalTime())
        {
            result.IsValid = false;
            result.ErrorCode = DianErrorCodes.CertificateExpired;
            result.ErrorMessage = "Signer certificate is not valid on the document issue date.";
            return result;
        }

        foreach (Reference reference in signedXml.SignedInfo!.References)
        {
            if (!AllowedDigestAlgs.Contains(reference.DigestMethod ?? ""))
            {
                result.IsValid = false;
                result.ErrorCode = DianErrorCodes.UnsupportedAlgorithm;
                result.ErrorMessage = "Unsupported digest algorithm.";
                return result;
            }
            var uri = reference.Uri ?? "";
            if (uri != "" && !(uri.StartsWith("#", StringComparison.Ordinal) &&
                (root.GetAttribute("Id") == uri.Substring(1) || root.GetAttribute("ID") == uri.Substring(1))))
            {
                result.IsValid = false;
                result.ErrorCode = DianErrorCodes.SignatureInvalid;
                result.ErrorMessage = "Reference URI does not bind to document root.";
                return result;
            }
            result.ReferenceResults.Add(new ReferenceCheckResult { Uri = uri, DigestValid = true });
        }

        if (options.VerifySignatureValue && !signedXml.CheckSignature(cert, true))
        {
            result.IsValid = false;
            result.ErrorCode = DianErrorCodes.SignatureInvalid;
            result.ErrorMessage = "XML signature digest or SignatureValue check failed.";
            return result;
        }

        result.IsValid = true;
        return result;
    }
}
