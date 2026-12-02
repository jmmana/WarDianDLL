"""Core contracts, Pydantic models, decimal money helpers, and typed error codes."""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

DianErrorCode = Literal[
    "invalid_nit",
    "invalid_dv",
    "dv_mismatch",
    "invalid_qr",
    "untrusted_qr_host",
    "invalid_input",
    "hash_mismatch",
    "invalid_xml",
    "unsupported_document_type",
    "missing_required_node",
    "catalog_unknown",
    "code_unknown",
    "signature_missing",
    "signature_invalid",
    "certificate_expired",
    "unsupported_algorithm",
    "session_expired",
    "captcha_rejected",
    "portal_unavailable",
    "document_not_found",
    "invalid_zip",
]

DianDocumentType = Literal["Invoice", "CreditNote", "DebitNote"]
DianEnvironment = Literal["Production", "Habilitation"]


class DianError(Exception):
    def __init__(self, code: DianErrorCode, message: str) -> None:
        super().__init__(message)
        self.code = code


class DianSupplier(BaseModel):
    model_config = ConfigDict(frozen=True)

    nit: str | None = None
    dv: str | None = None
    registration_name: str | None = None
    commercial_name: str | None = None
    tax_level_codes: list[str] = Field(default_factory=list)
    city: str | None = None
    department: str | None = None
    country_code: str | None = None
    email: str | None = None


class DianCustomer(BaseModel):
    model_config = ConfigDict(frozen=True)

    identification_type: str | None = None
    identification_number: str | None = None
    dv: str | None = None
    registration_name: str | None = None
    email: str | None = None


class DianTotals(BaseModel):
    model_config = ConfigDict(frozen=True)

    line_extension_amount: Decimal = Decimal("0.00")
    tax_exclusive_amount: Decimal = Decimal("0.00")
    tax_inclusive_amount: Decimal = Decimal("0.00")
    allowance_total_amount: Decimal = Decimal("0.00")
    charge_total_amount: Decimal = Decimal("0.00")
    payable_amount: Decimal = Decimal("0.00")


class DianTaxEntry(BaseModel):
    model_config = ConfigDict(frozen=True)

    code: str
    name: str | None = None
    taxable_amount: Decimal
    percent: Decimal
    tax_amount: Decimal


class DianPayment(BaseModel):
    model_config = ConfigDict(frozen=True)

    payment_means_id: str | None = None
    payment_means_code: str | None = None
    payment_due_date: str | None = None


class DianLineItem(BaseModel):
    model_config = ConfigDict(frozen=True)

    line_number: int
    code: str | None = None
    description: str | None = None
    quantity: Decimal
    unit_code: str | None = None
    unit_price: Decimal
    line_total: Decimal
    taxes: list[DianTaxEntry] = Field(default_factory=list)


class DianValidation(BaseModel):
    model_config = ConfigDict(frozen=True)

    validated: bool
    response_code: str | None = None
    status_description: str | None = None
    validation_date: str | None = None


class DianDocument(BaseModel):
    model_config = ConfigDict(frozen=True)

    document_type: DianDocumentType
    is_attached_document: bool = False
    number: str
    prefix: str | None = None
    consecutive: str | None = None
    cufe: str | None = None
    issue_date: str | None = None
    issue_time: str | None = None
    due_date: str | None = None
    currency: str | None = None
    environment: DianEnvironment | None = None
    supplier: DianSupplier
    customer: DianCustomer
    totals: DianTotals
    taxes: list[DianTaxEntry] = Field(default_factory=list)
    withholdings: list[DianTaxEntry] = Field(default_factory=list)
    payment: DianPayment | None = None
    items: list[DianLineItem] = Field(default_factory=list)
    dian_validation: DianValidation | None = None


class CaptchaChallenge(BaseModel):
    model_config = ConfigDict(frozen=True)

    session_token: str
    captcha_required: bool = True
    image_base64: str | None = None
    mime_type: str | None = None
    expires_at: str


def quantize_money(value: str | Decimal) -> Decimal:
    dec = value if isinstance(value, Decimal) else Decimal(value.strip())
    return dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def format_money(value: str | Decimal) -> str:
    return f"{quantize_money(value):.2f}"
