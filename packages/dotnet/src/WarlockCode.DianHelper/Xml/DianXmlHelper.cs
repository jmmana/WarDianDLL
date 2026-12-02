#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using WarlockCode.DianHelper.Core;
using WarlockCode.DianHelper.Nit;

namespace WarlockCode.DianHelper.Xml;

public sealed class XmlStructureValidationResult
{
    public bool IsValid { get; set; }
    public DianDocumentType? DocumentType { get; set; }
    public string? ErrorCode { get; set; }
    public string? ErrorMessage { get; set; }
}

public sealed class TaxBreakdown
{
    public List<DianTaxEntry> DocumentTaxes { get; set; } = new List<DianTaxEntry>();
    public List<DianTaxEntry> LineTaxes { get; set; } = new List<DianTaxEntry>();
    public List<DianTaxEntry> Withholdings { get; set; } = new List<DianTaxEntry>();
    public decimal TotalTaxesAmount { get; set; }
    public decimal TotalWithholdingsAmount { get; set; }
    public bool Reconciled { get; set; }
    public List<string> Warnings { get; set; } = new List<string>();
}

public sealed class DocumentReferenceItem
{
    public string Id { get; set; } = "";
    public string? Uuid { get; set; }
    public string? IssueDate { get; set; }
}

public sealed class PaymentAndRefs
{
    public string? PaymentType { get; set; }
    public string? PaymentMeansId { get; set; }
    public string? PaymentMeansCode { get; set; }
    public string? PaymentDueDate { get; set; }
    public List<DocumentReferenceItem> BillingReferences { get; set; } = new List<DocumentReferenceItem>();
    public List<DocumentReferenceItem> OrderReferences { get; set; } = new List<DocumentReferenceItem>();
    public List<DocumentReferenceItem> DespatchReferences { get; set; } = new List<DocumentReferenceItem>();
}

public static class DianXmlHelper
{
    public const string InvoiceNs = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2";
    public const string CreditNoteNs = "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2";
    public const string DebitNoteNs = "urn:oasis:names:specification:ubl:schema:xsd:DebitNote-2";
    public const string AttachedDocNs = "urn:oasis:names:specification:ubl:schema:xsd:AttachedDocument-2";
    public const string AppResponseNs = "urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2";
    public const string CbcNs = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";
    public const string CacNs = "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2";

    public const int DefaultMaxBytes = 10 * 1024 * 1024;
    public const int DefaultMaxDepth = 64;

    internal static XDocument LoadHardened(string xmlContent, int maxBytes = DefaultMaxBytes, int maxDepth = DefaultMaxDepth)
    {
        if (string.IsNullOrWhiteSpace(xmlContent))
            throw new DianException(DianErrorCodes.InvalidXml, "XML content must be non-empty.");
        if (Encoding.UTF8.GetByteCount(xmlContent) > maxBytes)
            throw new DianException(DianErrorCodes.InvalidXml, "XML input exceeds maximum size limit.");
        if (Regex.IsMatch(xmlContent, @"<!\s*(DOCTYPE|ENTITY)\b", RegexOptions.IgnoreCase))
            throw new DianException(DianErrorCodes.InvalidXml, "Prohibited DTD or ENTITY declaration detected.");

        var settings = new XmlReaderSettings
        {
            DtdProcessing = DtdProcessing.Prohibit,
            XmlResolver = null,
            IgnoreComments = false,
            IgnoreProcessingInstructions = false
        };

        try
        {
            using var sr = new StringReader(xmlContent);
            using var reader = XmlReader.Create(sr, settings);
            var doc = XDocument.Load(reader, LoadOptions.None);
            if (doc.Root == null)
                throw new DianException(DianErrorCodes.InvalidXml, "XML root element is missing.");

            void CheckDepth(XElement el, int depth)
            {
                if (depth > maxDepth)
                    throw new DianException(DianErrorCodes.InvalidXml, "XML nesting depth exceeds limit.");
                foreach (var ch in el.Elements()) CheckDepth(ch, depth + 1);
            }
            CheckDepth(doc.Root, 1);
            return doc;
        }
        catch (DianException)
        {
            throw;
        }
        catch (Exception ex)
        {
            throw new DianException(DianErrorCodes.InvalidXml, ex.Message);
        }
    }

    private static DianDocumentType? DetectType(XElement root)
    {
        var ns = root.Name.NamespaceName;
        if (root.Name.LocalName == "Invoice" && ns == InvoiceNs) return DianDocumentType.Invoice;
        if (root.Name.LocalName == "CreditNote" && ns == CreditNoteNs) return DianDocumentType.CreditNote;
        if (root.Name.LocalName == "DebitNote" && ns == DebitNoteNs) return DianDocumentType.DebitNote;
        return null;
    }

    private static (XElement innerRoot, bool isAttached, DianValidation? validation) UnwrapAttached(XElement root)
    {
        if (!(root.Name.LocalName == "AttachedDocument" && root.Name.NamespaceName == AttachedDocNs))
            return (root, false, null);

        var innerXml = root.Element(XName.Get("Attachment", CacNs))
            ?.Element(XName.Get("ExternalReference", CacNs))
            ?.Element(XName.Get("Description", CbcNs))?.Value;

        if (string.IsNullOrWhiteSpace(innerXml))
            throw new DianException(DianErrorCodes.MissingRequiredNode, "AttachedDocument is missing inner XML.");

        var innerRoot = LoadHardened(innerXml!).Root!;
        DianValidation? validation = null;
        var respXml = root.Element(XName.Get("ParentDocumentLineReference", CacNs))
            ?.Element(XName.Get("DocumentReference", CacNs))
            ?.Element(XName.Get("Attachment", CacNs))
            ?.Element(XName.Get("ExternalReference", CacNs))
            ?.Element(XName.Get("Description", CbcNs))?.Value;

        if (!string.IsNullOrWhiteSpace(respXml))
        {
            var respRoot = LoadHardened(respXml!).Root!;
            if (respRoot.Name.LocalName == "ApplicationResponse" && respRoot.Name.NamespaceName == AppResponseNs)
            {
                var resp = respRoot.Element(XName.Get("DocumentResponse", CacNs))
                    ?.Element(XName.Get("Response", CacNs));
                var code = resp?.Element(XName.Get("ResponseCode", CbcNs))?.Value?.Trim();
                var desc = resp?.Element(XName.Get("Description", CbcNs))?.Value?.Trim();
                var rDate = respRoot.Element(XName.Get("IssueDate", CbcNs))?.Value?.Trim();
                var rTime = respRoot.Element(XName.Get("IssueTime", CbcNs))?.Value?.Trim();
                validation = new DianValidation
                {
                    Validated = code == "02",
                    ResponseCode = code,
                    StatusDescription = desc,
                    ValidationDate = rDate != null && rTime != null ? rDate + "T" + rTime : rDate
                };
            }
        }
        return (innerRoot, true, validation);
    }

    public static XmlStructureValidationResult ValidateXmlStructure(string xmlContent)
    {
        XDocument doc;
        try { doc = LoadHardened(xmlContent); }
        catch (DianException ex)
        {
            return new XmlStructureValidationResult { IsValid = false, ErrorCode = ex.ErrorCode, ErrorMessage = ex.Message };
        }

        var root = doc.Root!;
        var isAttached = root.Name.LocalName == "AttachedDocument" && root.Name.NamespaceName == AttachedDocNs;
        if (!isAttached && DetectType(root) == null)
        {
            return new XmlStructureValidationResult
            {
                IsValid = false,
                ErrorCode = DianErrorCodes.UnsupportedDocumentType,
                ErrorMessage = "Unsupported UBL root element."
            };
        }

        XElement inner;
        try { inner = UnwrapAttached(root).innerRoot; }
        catch (DianException ex)
        {
            return new XmlStructureValidationResult { IsValid = false, ErrorCode = ex.ErrorCode, ErrorMessage = ex.Message };
        }

        var docType = DetectType(inner);
        if (docType == null)
        {
            return new XmlStructureValidationResult
            {
                IsValid = false,
                ErrorCode = DianErrorCodes.UnsupportedDocumentType,
                ErrorMessage = "Unsupported inner UBL document type."
            };
        }

        var uuid = inner.Element(XName.Get("UUID", CbcNs))?.Value?.Trim();
        var supplier = inner.Element(XName.Get("AccountingSupplierParty", CacNs));
        var customer = inner.Element(XName.Get("AccountingCustomerParty", CacNs));
        var monetary = inner.Element(XName.Get("LegalMonetaryTotal", CacNs)) ?? inner.Element(XName.Get("RequestedMonetaryTotal", CacNs));
        var lineTag = docType == DianDocumentType.Invoice ? "InvoiceLine" :
                      docType == DianDocumentType.CreditNote ? "CreditNoteLine" : "DebitNoteLine";
        var hasLines = inner.Elements(XName.Get(lineTag, CacNs)).Any();

        if (string.IsNullOrEmpty(uuid) || supplier == null || customer == null || monetary == null || !hasLines)
        {
            return new XmlStructureValidationResult
            {
                IsValid = false,
                DocumentType = docType,
                ErrorCode = DianErrorCodes.MissingRequiredNode,
                ErrorMessage = "Missing required UBL nodes."
            };
        }

        return new XmlStructureValidationResult { IsValid = true, DocumentType = docType };
    }

    private static List<DianTaxEntry> ParseTaxEntries(XElement parent, string totalElementName)
    {
        var list = new List<DianTaxEntry>();
        foreach (var tt in parent.Elements(XName.Get(totalElementName, CacNs)))
        {
            foreach (var sub in tt.Elements(XName.Get("TaxSubtotal", CacNs)))
            {
                var cat = sub.Element(XName.Get("TaxCategory", CacNs));
                var scheme = cat?.Element(XName.Get("TaxScheme", CacNs));
                list.Add(new DianTaxEntry
                {
                    Code = scheme?.Element(XName.Get("ID", CbcNs))?.Value?.Trim() ?? "ZZ",
                    Name = scheme?.Element(XName.Get("Name", CbcNs))?.Value?.Trim(),
                    TaxableAmount = DecimalFormatting.ParseInvariant(sub.Element(XName.Get("TaxableAmount", CbcNs))?.Value),
                    Percent = DecimalFormatting.ParseInvariant(cat?.Element(XName.Get("Percent", CbcNs))?.Value),
                    TaxAmount = DecimalFormatting.ParseInvariant(sub.Element(XName.Get("TaxAmount", CbcNs))?.Value)
                });
            }
        }
        return list;
    }

    public static DianDocument ParseDianXml(string xmlContent)
    {
        var doc = LoadHardened(xmlContent);
        var root = doc.Root!;
        var isTopSupported = (root.Name.LocalName == "AttachedDocument" && root.Name.NamespaceName == AttachedDocNs) || DetectType(root) != null;
        if (!isTopSupported)
            throw new DianException(DianErrorCodes.UnsupportedDocumentType, "Unsupported UBL root element.");

        var (inner, isAttached, validation) = UnwrapAttached(root);
        var docType = DetectType(inner) ?? throw new DianException(DianErrorCodes.UnsupportedDocumentType, "Unsupported UBL document.");

        var number = inner.Element(XName.Get("ID", CbcNs))?.Value?.Trim();
        var uuid = inner.Element(XName.Get("UUID", CbcNs))?.Value?.Trim();
        var supplierEl = inner.Element(XName.Get("AccountingSupplierParty", CacNs));
        var customerEl = inner.Element(XName.Get("AccountingCustomerParty", CacNs));
        var monetary = inner.Element(XName.Get("LegalMonetaryTotal", CacNs)) ?? inner.Element(XName.Get("RequestedMonetaryTotal", CacNs));

        var lineTag = docType == DianDocumentType.Invoice ? "InvoiceLine" :
                      docType == DianDocumentType.CreditNote ? "CreditNoteLine" : "DebitNoteLine";
        var qtyTag = docType == DianDocumentType.Invoice ? "InvoicedQuantity" :
                     docType == DianDocumentType.CreditNote ? "CreditedQuantity" : "DebitedQuantity";

        var items = new List<DianLineItem>();
        foreach (var line in inner.Elements(XName.Get(lineTag, CacNs)))
        {
            var idRaw = line.Element(XName.Get("ID", CbcNs))?.Value?.Trim();
            var qtyEl = line.Element(XName.Get(qtyTag, CbcNs));
            var itemEl = line.Element(XName.Get("Item", CacNs));
            var lineTotal = DecimalFormatting.ParseInvariant(line.Element(XName.Get("LineExtensionAmount", CbcNs))?.Value);
            var priceVal = line.Element(XName.Get("Price", CacNs))?.Element(XName.Get("PriceAmount", CbcNs))?.Value;
            items.Add(new DianLineItem
            {
                LineNumber = int.TryParse(idRaw, out var ln) ? ln : items.Count + 1,
                Code = itemEl?.Element(XName.Get("StandardItemIdentification", CacNs))?.Element(XName.Get("ID", CbcNs))?.Value?.Trim(),
                Description = itemEl?.Element(XName.Get("Description", CbcNs))?.Value?.Trim(),
                Quantity = qtyEl != null ? DecimalFormatting.ParseInvariant(qtyEl.Value) : 1m,
                UnitCode = qtyEl?.Attribute("unitCode")?.Value,
                UnitPrice = priceVal != null ? DecimalFormatting.ParseInvariant(priceVal) : lineTotal,
                LineTotal = lineTotal,
                Taxes = ParseTaxEntries(line, "TaxTotal")
            });
        }

        if (string.IsNullOrEmpty(number) || string.IsNullOrEmpty(uuid) || supplierEl == null || customerEl == null || monetary == null || items.Count == 0)
            throw new DianException(DianErrorCodes.MissingRequiredNode, "Document is missing required nodes.");

        var numMatch = Regex.Match(number!, @"\A([A-Za-z-]+)?([0-9]+)\z");
        var prof = inner.Element(XName.Get("ProfileExecutionID", CbcNs))?.Value?.Trim();
        DianEnvironment? env = prof == "1" ? DianEnvironment.Production : prof == "2" ? DianEnvironment.Habilitation : (DianEnvironment?)null;

        var supParty = supplierEl!.Element(XName.Get("Party", CacNs));
        var supTax = supParty?.Element(XName.Get("PartyTaxScheme", CacNs));
        var supComp = supTax?.Element(XName.Get("CompanyID", CbcNs));
        var supNit = supComp?.Value?.Trim();
        var supDv = supComp?.Attribute("schemeID")?.Value;
        if (string.IsNullOrEmpty(supDv) && !string.IsNullOrEmpty(supNit) && Regex.IsMatch(supNit!, @"\A[0-9]{1,15}\z"))
            supDv = NitHelper.CalculateVerificationDigit(supNit!).ToString();

        var supLocAddr = supParty?.Element(XName.Get("PhysicalLocation", CacNs))?.Element(XName.Get("Address", CacNs));
        var taxLevelRaw = supTax?.Element(XName.Get("TaxLevelCode", CbcNs))?.Value?.Trim() ?? "";

        var supplier = new DianSupplier
        {
            Nit = supNit,
            Dv = supDv,
            RegistrationName = supTax?.Element(XName.Get("RegistrationName", CbcNs))?.Value?.Trim(),
            CommercialName = supParty?.Element(XName.Get("PartyName", CacNs))?.Element(XName.Get("Name", CbcNs))?.Value?.Trim(),
            TaxLevelCodes = taxLevelRaw.Split(new[] { ';', ',' }, StringSplitOptions.RemoveEmptyEntries).Select(s => s.Trim()).ToList(),
            City = supLocAddr?.Element(XName.Get("CityName", CbcNs))?.Value?.Trim(),
            Department = supLocAddr?.Element(XName.Get("Department", CbcNs))?.Value?.Trim(),
            CountryCode = supLocAddr?.Element(XName.Get("Country", CacNs))?.Element(XName.Get("IdentificationCode", CbcNs))?.Value?.Trim(),
            Email = supParty?.Element(XName.Get("Contact", CacNs))?.Element(XName.Get("ElectronicMail", CbcNs))?.Value?.Trim()
        };

        var custParty = customerEl!.Element(XName.Get("Party", CacNs));
        var custTax = custParty?.Element(XName.Get("PartyTaxScheme", CacNs));
        var custComp = custTax?.Element(XName.Get("CompanyID", CbcNs));
        var customer = new DianCustomer
        {
            IdentificationType = custComp?.Attribute("schemeName")?.Value,
            IdentificationNumber = custComp?.Value?.Trim(),
            Dv = custComp?.Attribute("schemeID")?.Value,
            RegistrationName = custTax?.Element(XName.Get("RegistrationName", CbcNs))?.Value?.Trim(),
            Email = custParty?.Element(XName.Get("Contact", CacNs))?.Element(XName.Get("ElectronicMail", CbcNs))?.Value?.Trim()
        };

        var payEl = inner.Element(XName.Get("PaymentMeans", CacNs));
        var payment = payEl == null ? null : new DianPayment
        {
            PaymentMeansId = payEl.Element(XName.Get("ID", CbcNs))?.Value?.Trim(),
            PaymentMeansCode = payEl.Element(XName.Get("PaymentMeansCode", CbcNs))?.Value?.Trim(),
            PaymentDueDate = payEl.Element(XName.Get("PaymentDueDate", CbcNs))?.Value?.Trim()
        };

        return new DianDocument
        {
            DocumentType = docType,
            IsAttachedDocument = isAttached,
            Number = number!,
            Prefix = numMatch.Success && numMatch.Groups[1].Success ? numMatch.Groups[1].Value : null,
            Consecutive = numMatch.Success && numMatch.Groups[2].Success ? numMatch.Groups[2].Value : null,
            Cufe = uuid,
            IssueDate = inner.Element(XName.Get("IssueDate", CbcNs))?.Value?.Trim(),
            IssueTime = inner.Element(XName.Get("IssueTime", CbcNs))?.Value?.Trim(),
            DueDate = inner.Element(XName.Get("DueDate", CbcNs))?.Value?.Trim(),
            Currency = inner.Element(XName.Get("DocumentCurrencyCode", CbcNs))?.Value?.Trim(),
            Environment = env,
            Supplier = supplier,
            Customer = customer,
            Totals = new DianTotals
            {
                LineExtensionAmount = DecimalFormatting.ParseInvariant(monetary!.Element(XName.Get("LineExtensionAmount", CbcNs))?.Value),
                TaxExclusiveAmount = DecimalFormatting.ParseInvariant(monetary.Element(XName.Get("TaxExclusiveAmount", CbcNs))?.Value),
                TaxInclusiveAmount = DecimalFormatting.ParseInvariant(monetary.Element(XName.Get("TaxInclusiveAmount", CbcNs))?.Value),
                AllowanceTotalAmount = DecimalFormatting.ParseInvariant(monetary.Element(XName.Get("AllowanceTotalAmount", CbcNs))?.Value),
                ChargeTotalAmount = DecimalFormatting.ParseInvariant(monetary.Element(XName.Get("ChargeTotalAmount", CbcNs))?.Value),
                PayableAmount = DecimalFormatting.ParseInvariant(monetary.Element(XName.Get("PayableAmount", CbcNs))?.Value)
            },
            Taxes = ParseTaxEntries(inner, "TaxTotal"),
            Withholdings = ParseTaxEntries(inner, "WithholdingTaxTotal"),
            Payment = payment,
            Items = items,
            DianValidation = validation
        };
    }

    public static TaxBreakdown ExtractTaxesBreakdown(string xmlContent) =>
        ExtractTaxesBreakdown(ParseDianXml(xmlContent));

    public static TaxBreakdown ExtractTaxesBreakdown(DianDocument doc)
    {
        var lineTaxes = doc.Items.SelectMany(i => i.Taxes).ToList();
        var totalTaxes = doc.Taxes.Sum(t => t.TaxAmount);
        var totalWithholdings = doc.Withholdings.Sum(w => w.TaxAmount);
        var warnings = new List<string>();
        if (doc.Totals.TaxExclusiveAmount + totalTaxes != doc.Totals.TaxInclusiveAmount)
        {
            warnings.Add("Document TaxExclusiveAmount + DocumentTaxes does not equal TaxInclusiveAmount.");
        }
        return new TaxBreakdown
        {
            DocumentTaxes = doc.Taxes,
            LineTaxes = lineTaxes,
            Withholdings = doc.Withholdings,
            TotalTaxesAmount = totalTaxes,
            TotalWithholdingsAmount = totalWithholdings,
            Reconciled = warnings.Count == 0,
            Warnings = warnings
        };
    }

    public static PaymentAndRefs ExtractPaymentAndRefs(string xmlContent)
    {
        var root = LoadHardened(xmlContent).Root!;
        var (inner, _, _) = UnwrapAttached(root);
        var doc = ParseDianXml(xmlContent);

        var result = new PaymentAndRefs
        {
            PaymentMeansId = doc.Payment?.PaymentMeansId,
            PaymentMeansCode = doc.Payment?.PaymentMeansCode,
            PaymentDueDate = doc.Payment?.PaymentDueDate ?? doc.DueDate,
            PaymentType = doc.Payment?.PaymentMeansId == "1" ? "contado" :
                          doc.Payment?.PaymentMeansId == "2" ? "credito" : null
        };

        foreach (var br in inner.Elements(XName.Get("BillingReference", CacNs)))
        {
            var invRef = br.Element(XName.Get("InvoiceDocumentReference", CacNs)) ?? br;
            var id = invRef.Element(XName.Get("ID", CbcNs))?.Value?.Trim();
            if (!string.IsNullOrEmpty(id))
            {
                result.BillingReferences.Add(new DocumentReferenceItem
                {
                    Id = id!,
                    Uuid = invRef.Element(XName.Get("UUID", CbcNs))?.Value?.Trim(),
                    IssueDate = invRef.Element(XName.Get("IssueDate", CbcNs))?.Value?.Trim()
                });
            }
        }
        foreach (var orRef in inner.Elements(XName.Get("OrderReference", CacNs)))
        {
            var id = orRef.Element(XName.Get("ID", CbcNs))?.Value?.Trim();
            if (!string.IsNullOrEmpty(id))
            {
                result.OrderReferences.Add(new DocumentReferenceItem { Id = id! });
            }
        }
        foreach (var dRef in inner.Elements(XName.Get("DespatchDocumentReference", CacNs)))
        {
            var id = dRef.Element(XName.Get("ID", CbcNs))?.Value?.Trim();
            if (!string.IsNullOrEmpty(id))
            {
                result.DespatchReferences.Add(new DocumentReferenceItem { Id = id! });
            }
        }
        return result;
    }

    public static PaymentAndRefs ExtractPaymentAndRefs(DianDocument doc) => new PaymentAndRefs
    {
        PaymentMeansId = doc.Payment?.PaymentMeansId,
        PaymentMeansCode = doc.Payment?.PaymentMeansCode,
        PaymentDueDate = doc.Payment?.PaymentDueDate ?? doc.DueDate,
        PaymentType = doc.Payment?.PaymentMeansId == "1" ? "contado" :
                      doc.Payment?.PaymentMeansId == "2" ? "credito" : null
    };
}
