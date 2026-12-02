using System.Text.Json;
using WarlockCode.DianHelper.Batch;
using WarlockCode.DianHelper.Catalogs;
using WarlockCode.DianHelper.Core;
using WarlockCode.DianHelper.Cufe;
using WarlockCode.DianHelper.Portal;
using WarlockCode.DianHelper.Security;
using WarlockCode.DianHelper.Xml;
using Xunit;

namespace WarlockCode.DianHelper.Tests;

public class AllContractsTests
{
    private static string SpecPath(params string[] parts) =>
        Path.Combine(new[] { AppContext.BaseDirectory, "spec" }.Concat(parts).ToArray());

    [Fact]
    public void ValidatesErrorCodesAndCoreModels()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(SpecPath("contracts", "error-codes.json")));
        Assert.True(doc.RootElement.GetProperty("codes").GetArrayLength() >= 20);
        var ex = new DianException(DianErrorCodes.InvalidXml, "bad xml");
        Assert.Equal("invalid_xml", ex.ErrorCode);
    }

    [Fact]
    public void ValidatesQrCasesContract()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(SpecPath("contracts", "qr-cases.json")));
        foreach (var entry in doc.RootElement.EnumerateArray())
        {
            var res = CufeHelper.ParseQrUrl(entry.GetProperty("input").GetString()!);
            Assert.Equal(entry.GetProperty("isValid").GetBoolean(), res.IsValid);
            Assert.Equal(entry.GetProperty("errorCode").GetString(), res.ErrorCode);
            var exp = entry.GetProperty("expected");
            Assert.Equal(exp.GetProperty("numFac").GetString(), res.NumFac);
            Assert.Equal(exp.GetProperty("cufe").GetString(), res.Cufe);
            Assert.Equal(exp.GetProperty("verificationUrl").GetString(), res.VerificationUrl);
        }
    }

    [Fact]
    public void ValidatesCufeCasesContract()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(SpecPath("contracts", "cufe-cases.json")));
        foreach (var entry in doc.RootElement.EnumerateArray())
        {
            var inp = entry.GetProperty("input");
            var taxes = inp.GetProperty("taxes").EnumerateArray().Select(t => new CufeTaxAmount
            {
                Code = t.GetProperty("code").GetString()!,
                Amount = decimal.Parse(t.GetProperty("amount").GetString()!, System.Globalization.CultureInfo.InvariantCulture)
            }).ToList();

            var res = CufeHelper.VerifyCufeOrCude(new CufeVerificationInput
            {
                Environment = inp.GetProperty("environment").GetString()!,
                Number = inp.GetProperty("number").GetString()!,
                IssueDate = inp.GetProperty("issueDate").GetString()!,
                IssueTime = inp.GetProperty("issueTime").GetString()!,
                SubtotalAmount = decimal.Parse(inp.GetProperty("subtotalAmount").GetString()!, System.Globalization.CultureInfo.InvariantCulture),
                Taxes = taxes,
                TotalAmount = decimal.Parse(inp.GetProperty("totalAmount").GetString()!, System.Globalization.CultureInfo.InvariantCulture),
                SupplierNit = inp.GetProperty("supplierNit").GetString()!,
                CustomerId = inp.GetProperty("customerId").GetString()!,
                SecretKey = inp.GetProperty("secretKey").GetString()!
            }, entry.GetProperty("expectedHash").GetString()!, debug: true);

            Assert.Equal(entry.GetProperty("expectedValid").GetBoolean(), res.IsValid);
            Assert.Equal(entry.GetProperty("expectedErrorCode").GetString(), res.ErrorCode);
        }
    }

    [Fact]
    public void ValidatesXmlContracts()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(SpecPath("contracts", "xml-expected.json")));
        foreach (var entry in doc.RootElement.GetProperty("fixtures").EnumerateArray())
        {
            var xml = File.ReadAllText(SpecPath("fixtures", "xml", entry.GetProperty("file").GetString()!));
            var st = DianXmlHelper.ValidateXmlStructure(xml);
            var expSt = entry.GetProperty("structure");
            Assert.Equal(expSt.GetProperty("isValid").GetBoolean(), st.IsValid);
            Assert.Equal(expSt.GetProperty("errorCode").GetString(), st.ErrorCode);
            if (st.IsValid)
            {
                var parsed = DianXmlHelper.ParseDianXml(xml);
                var tb = DianXmlHelper.ExtractTaxesBreakdown(parsed);
                var pr = DianXmlHelper.ExtractPaymentAndRefs(xml);
                Assert.NotNull(parsed.Number);
                Assert.True(tb.TotalTaxesAmount >= 0m);
                Assert.NotNull(pr);
            }
        }
    }

    [Fact]
    public void ValidatesCatalogContractsAndSync()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(SpecPath("contracts", "catalog-cases.json")));
        foreach (var entry in doc.RootElement.EnumerateArray())
        {
            var res = CatalogHelper.LookupCatalogCode(entry.GetProperty("catalog").GetString()!, entry.GetProperty("code").GetString()!);
            Assert.Equal(entry.GetProperty("found").GetBoolean(), res.Found);
            Assert.Equal(entry.GetProperty("expectedName").GetString(), res.Name);
            Assert.Equal(entry.GetProperty("errorCode").GetString(), res.ErrorCode);
        }
    }

    [Fact]
    public void ValidatesSignatureContracts()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(SpecPath("contracts", "signature-cases.json")));
        foreach (var entry in doc.RootElement.EnumerateArray())
        {
            var xml = File.ReadAllText(SpecPath("fixtures", "signed", entry.GetProperty("file").GetString()!));
            var res = SignatureHelper.VerifyOfficialSigningCertificates(xml);
            Assert.Equal(entry.GetProperty("isValid").GetBoolean(), res.IsValid);
            Assert.Equal(entry.GetProperty("errorCode").GetString(), res.ErrorCode);
        }
    }

    [Fact]
    public void ValidatesBatchContracts()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(SpecPath("contracts", "batch-expected.json")));
        foreach (var entry in doc.RootElement.GetProperty("cases").EnumerateArray())
        {
            var kind = entry.GetProperty("kind").GetString();
            var inputs = kind == "xmlList"
                ? entry.GetProperty("files").EnumerateArray().Select(f => BatchInputItem.FromFile(SpecPath("fixtures", "xml", f.GetString()!))).ToList()
                : new List<BatchInputItem> { BatchInputItem.FromZipFile(SpecPath("fixtures", "batch", entry.GetProperty("file").GetString()!)) };
            var report = BatchHelper.BatchValidateInvoices(inputs);
            var exp = entry.GetProperty("expected");
            Assert.Equal(exp.GetProperty("totalDocuments").GetInt32(), report.TotalDocuments);
            Assert.Equal(exp.GetProperty("validDocuments").GetInt32(), report.ValidDocuments);
            Assert.Equal(exp.GetProperty("invalidDocuments").GetInt32(), report.InvalidDocuments);
        }
    }

    [Fact]
    public async Task ValidatesPortalContracts()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(SpecPath("contracts", "portal-cases.json")));
        foreach (var entry in doc.RootElement.GetProperty("cufeCases").EnumerateArray())
        {
            var transport = new MockTransport(entry);
            var opts = new PortalOptions { SecretKey = "test-caller-secret-key-2026", Transport = transport };
            var challenge = await PortalHelper.StartCufeLookup(entry.GetProperty("cufe").GetString()!, opts);
            var res = await PortalHelper.CompleteCufeLookup(challenge.SessionToken, entry.GetProperty("captchaText").GetString()!, opts);
            Assert.Equal(entry.GetProperty("expectedSuccess").GetBoolean(), res.IsValid);
            Assert.Equal(entry.GetProperty("expectedErrorCode").GetString(), res.ErrorCode);
        }
    }

    private sealed class MockTransport : IPortalTransport
    {
        private readonly JsonElement _entry;
        public MockTransport(JsonElement entry) => _entry = entry.Clone();
        public Task<PortalTransportResponse> SendAsync(PortalTransportRequest request)
        {
            if (request.Method == "GET")
            {
                var st = _entry.GetProperty("mockStartResponse");
                return Task.FromResult(new PortalTransportResponse
                {
                    Status = st.GetProperty("status").GetInt32(),
                    Body = st.GetRawText()
                });
            }
            var comp = _entry.GetProperty("mockCompleteResponse");
            return Task.FromResult(new PortalTransportResponse
            {
                Status = comp.GetProperty("status").GetInt32(),
                Body = comp.GetProperty("body").GetRawText()
            });
        }
    }
}
