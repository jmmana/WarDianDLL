#nullable enable
using System;
using WarlockCode.DianHelper.Core;

namespace WarlockCode.DianHelper.Catalogs;

public enum CatalogName
{
    Taxes,
    IdentificationTypes,
    PaymentMeans,
    PaymentForms,
    CreditNoteConcepts,
    DebitNoteConcepts,
    FiscalResponsibilities,
    RadianEvents,
    Units,
    Currencies,
    Countries
}

public sealed class CatalogLookupResult
{
    public bool Found { get; set; }
    public string? Code { get; set; }
    public string? Name { get; set; }
    public string? Description { get; set; }
    public string? CatalogVersion { get; set; }
    public string? ErrorCode { get; set; }
    public string? ErrorMessage { get; set; }
}

public static class CatalogHelper
{
    public static CatalogLookupResult LookupCatalogCode(CatalogName catalog, string code) =>
        LookupCatalogCode(catalog.ToString(), code);

    public static CatalogLookupResult LookupCatalogCode(string catalog, string code)
    {
        if (string.IsNullOrWhiteSpace(catalog) || !CatalogData.All.TryGetValue(catalog.Trim(), out var cat))
        {
            return new CatalogLookupResult
            {
                Found = false,
                ErrorCode = DianErrorCodes.CatalogUnknown,
                ErrorMessage = $"Unknown DIAN catalog: {catalog}"
            };
        }

        var normalized = (code ?? "").Trim();
        if (!cat.Items.TryGetValue(normalized, out var item))
        {
            return new CatalogLookupResult
            {
                Found = false,
                CatalogVersion = cat.Version,
                ErrorCode = DianErrorCodes.CodeUnknown,
                ErrorMessage = $"Code '{normalized}' was not found in catalog."
            };
        }

        return new CatalogLookupResult
        {
            Found = true,
            Code = item.Code,
            Name = item.Name,
            Description = item.Description,
            CatalogVersion = cat.Version
        };
    }
}
