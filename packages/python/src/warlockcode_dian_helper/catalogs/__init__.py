"""Offline lookup for DIAN reference catalogs."""

from __future__ import annotations

from enum import Enum

from pydantic import BaseModel, ConfigDict

from ..core import DianErrorCode
from ._data import CATALOG_DATA


class CatalogName(str, Enum):
    TAXES = "taxes"
    IDENTIFICATION_TYPES = "identificationTypes"
    PAYMENT_MEANS = "paymentMeans"
    PAYMENT_FORMS = "paymentForms"
    CREDIT_NOTE_CONCEPTS = "creditNoteConcepts"
    DEBIT_NOTE_CONCEPTS = "debitNoteConcepts"
    FISCAL_RESPONSIBILITIES = "fiscalResponsibilities"
    RADIAN_EVENTS = "radianEvents"
    UNITS = "units"
    CURRENCIES = "currencies"
    COUNTRIES = "countries"


class CatalogLookupResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    found: bool
    code: str | None = None
    name: str | None = None
    description: str | None = None
    catalog_version: str | None = None
    error_code: DianErrorCode | None = None
    error_message: str | None = None


def lookup_catalog_code(catalog: CatalogName | str, code: str) -> CatalogLookupResult:
    cat_key = catalog.value if isinstance(catalog, CatalogName) else str(catalog).strip()
    cat = next((v for k, v in CATALOG_DATA.items() if k.lower() == cat_key.lower()), None)
    if cat is None:
        return CatalogLookupResult(
            found=False,
            error_code="catalog_unknown",
            error_message=f"Unknown DIAN catalog: {cat_key}",
        )

    norm_code = code.strip().upper()
    hit = next((item for item in cat["items"] if str(item["code"]).upper() == norm_code), None)
    if hit is None:
        return CatalogLookupResult(
            found=False,
            catalog_version=str(cat["version"]),
            error_code="code_unknown",
            error_message=f"Code '{code.strip()}' was not found in catalog.",
        )

    return CatalogLookupResult(
        found=True,
        code=str(hit["code"]),
        name=str(hit["name"]),
        description=str(hit.get("description", "")),
        catalog_version=str(cat["version"]),
    )
