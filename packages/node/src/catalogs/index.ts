import type { DianErrorCode } from "../core/index.js";
import { CATALOG_DATA } from "./catalogData.generated.js";

export enum CatalogName {
  Taxes = "taxes",
  IdentificationTypes = "identificationTypes",
  PaymentMeans = "paymentMeans",
  PaymentForms = "paymentForms",
  CreditNoteConcepts = "creditNoteConcepts",
  DebitNoteConcepts = "debitNoteConcepts",
  FiscalResponsibilities = "fiscalResponsibilities",
  RadianEvents = "radianEvents",
  Units = "units",
  Currencies = "currencies",
  Countries = "countries",
}

export interface CatalogLookupResult {
  found: boolean;
  code: string | null;
  name: string | null;
  description: string | null;
  catalogVersion: string | null;
  errorCode: DianErrorCode | null;
  errorMessage: string | null;
}

export function lookupCatalogCode(catalog: CatalogName | string, code: string): CatalogLookupResult {
  const catalogKey = String(catalog).trim();
  const cat = Object.entries(CATALOG_DATA).find(
    ([key]) => key.toLowerCase() === catalogKey.toLowerCase(),
  )?.[1];

  if (!cat) {
    return {
      found: false,
      code: null,
      name: null,
      description: null,
      catalogVersion: null,
      errorCode: "catalog_unknown",
      errorMessage: `Unknown DIAN catalog: ${catalogKey}`,
    };
  }

  const normalizedCode = code.trim().toUpperCase();
  const item = cat.items.find((entry) => entry.code.toUpperCase() === normalizedCode);

  if (!item) {
    return {
      found: false,
      code: null,
      name: null,
      description: null,
      catalogVersion: cat.version,
      errorCode: "code_unknown",
      errorMessage: `Code '${code.trim()}' was not found in catalog '${cat.catalog}'.`,
    };
  }

  return {
    found: true,
    code: item.code,
    name: item.name,
    description: item.description,
    catalogVersion: cat.version,
    errorCode: null,
    errorMessage: null,
  };
}
