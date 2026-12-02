"""QR parsing and SHA-384 CUFE/CUDE verification."""

from __future__ import annotations

import hashlib
import hmac
import re
from decimal import Decimal, InvalidOperation
from typing import Literal
from urllib.parse import parse_qsl, quote, urlparse

from pydantic import BaseModel, ConfigDict, Field

from ..core import DianErrorCode, format_money, quantize_money

_TRUSTED_HOSTS = frozenset({"catalogo-vpfe.dian.gov.co", "catalogo-vpfe-hab.dian.gov.co"})
_HEX96_RE = re.compile(r"^[0-9a-fA-F]{96}$")


class QrData(BaseModel):
    model_config = ConfigDict(frozen=True)

    is_valid: bool
    num_fac: str | None = None
    fec_fac: str | None = None
    hor_fac: str | None = None
    nit_fac: str | None = None
    doc_adq: str | None = None
    val_fac: Decimal | None = None
    val_iva: Decimal | None = None
    val_otro_im: Decimal | None = None
    val_tol_fac: Decimal | None = None
    cufe: str | None = None
    verification_url: str | None = None
    error_code: DianErrorCode | None = None
    error_message: str | None = None


class CufeTaxAmount(BaseModel):
    model_config = ConfigDict(frozen=True)

    code: str
    amount: Decimal | str


class CufeVerificationInput(BaseModel):
    model_config = ConfigDict(frozen=True)

    document_type: Literal["Invoice", "CreditNote", "DebitNote", "Event"] = "Invoice"
    environment: Literal["1", "2"] = "1"
    number: str
    issue_date: str
    issue_time: str
    subtotal_amount: Decimal | str
    taxes: list[CufeTaxAmount] = Field(default_factory=list)
    total_amount: Decimal | str
    supplier_nit: str
    customer_id: str
    secret_key: str


class CufeVerificationResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    is_valid: bool
    computed_hash: str | None = None
    algorithm: Literal["SHA-384"] = "SHA-384"
    canonical_string: str | None = None
    error_code: DianErrorCode | None = None
    error_message: str | None = None


def build_verification_url(cufe: str) -> str:
    return f"https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey={quote(cufe.strip(), safe='')}"


def _parse_dec_opt(raw: str | None) -> tuple[bool, Decimal | None]:
    if raw is None or not raw.strip():
        return False, None
    try:
        return True, quantize_money(raw)
    except (InvalidOperation, ValueError):
        return False, None


def parse_qr_url(qr_string: str) -> QrData:
    if not isinstance(qr_string, str) or not qr_string.strip():
        return QrData(is_valid=False, error_code="invalid_qr", error_message="QR payload must be non-empty.")

    trimmed = qr_string.strip()
    fields: dict[str, str] = {}
    duplicate = False
    trusted_host = True

    if trimmed.lower().startswith(("http://", "https://")):
        parsed = urlparse(trimmed)
        if not parsed.netloc:
            return QrData(is_valid=False, error_code="invalid_qr", error_message="Malformed QR URL.")
        trusted_host = parsed.scheme.lower() == "https" and (parsed.hostname or "").lower() in _TRUSTED_HOSTS
        for key, val in parse_qsl(parsed.query, keep_blank_values=True):
            k = key.strip()
            if k in fields:
                duplicate = True
            fields[k] = val.strip()
    else:
        for line in trimmed.splitlines():
            if ":" not in line:
                continue
            k, v = line.split(":", 1)
            key = k.strip()
            val = v.strip()
            if key.upper() == "URL":
                u = urlparse(val)
                trusted_host = u.scheme.lower() == "https" and (u.hostname or "").lower() in _TRUSTED_HOSTS
                continue
            if key in fields:
                duplicate = True
            fields[key] = val

    if duplicate:
        return QrData(is_valid=False, error_code="invalid_qr", error_message="Duplicate QR parameter.")

    num_fac = fields.get("NumFac") or None
    fec_fac = fields.get("FecFac") or None
    hor_fac = fields.get("HorFac") or None
    nit_fac = fields.get("NitFac") or None
    doc_adq = fields.get("DocAdq") or None
    ok_fac, val_fac = _parse_dec_opt(fields.get("ValFac"))
    ok_iva, val_iva = _parse_dec_opt(fields.get("ValIva"))
    ok_otr, val_otro = _parse_dec_opt(fields.get("ValOtroIm"))
    ok_tot, val_tol = _parse_dec_opt(fields.get("ValTolFac"))
    cufe = fields.get("CUFE") or fields.get("CUDE") or fields.get("documentkey") or None

    if not trusted_host:
        return QrData(
            is_valid=False,
            num_fac=num_fac,
            fec_fac=fec_fac,
            hor_fac=hor_fac,
            nit_fac=nit_fac,
            doc_adq=doc_adq,
            val_fac=val_fac,
            val_iva=val_iva,
            val_otro_im=val_otro,
            val_tol_fac=val_tol,
            cufe=cufe,
            verification_url=None,
            error_code="untrusted_qr_host",
            error_message="QR URL must use HTTPS on an official DIAN domain.",
        )

    if not all([num_fac, fec_fac, hor_fac, nit_fac, doc_adq, cufe, ok_fac, ok_iva, ok_otr, ok_tot]):
        return QrData(
            is_valid=False,
            num_fac=num_fac,
            fec_fac=fec_fac,
            hor_fac=hor_fac,
            nit_fac=nit_fac,
            doc_adq=doc_adq,
            val_fac=val_fac,
            val_iva=val_iva,
            val_otro_im=val_otro,
            val_tol_fac=val_tol,
            cufe=cufe,
            verification_url=None,
            error_code="invalid_qr",
            error_message="QR payload is missing required DIAN fields.",
        )

    assert cufe is not None
    return QrData(
        is_valid=True,
        num_fac=num_fac,
        fec_fac=fec_fac,
        hor_fac=hor_fac,
        nit_fac=nit_fac,
        doc_adq=doc_adq,
        val_fac=val_fac,
        val_iva=val_iva,
        val_otro_im=val_otro,
        val_tol_fac=val_tol,
        cufe=cufe,
        verification_url=build_verification_url(cufe),
    )


def build_canonical_string(inp: CufeVerificationInput) -> str:
    def tax_val(code: str) -> str:
        for item in inp.taxes:
            if item.code.strip() == code:
                return format_money(item.amount)
        return "0.00"

    return "".join(
        [
            inp.number.strip(),
            inp.issue_date.strip(),
            inp.issue_time.strip(),
            format_money(inp.subtotal_amount),
            "01",
            tax_val("01"),
            "04",
            tax_val("04"),
            "03",
            tax_val("03"),
            format_money(inp.total_amount),
            inp.supplier_nit.strip(),
            inp.customer_id.strip(),
            inp.secret_key.strip(),
            inp.environment,
        ]
    )


def verify_cufe_or_cude(
    inp: CufeVerificationInput,
    expected_hash: str,
    *,
    debug: bool = False,
) -> CufeVerificationResult:
    if (
        not inp.number.strip()
        or not inp.issue_date.strip()
        or not inp.issue_time.strip()
        or not inp.supplier_nit.strip()
        or not inp.customer_id.strip()
        or not inp.secret_key.strip()
        or not _HEX96_RE.match(expected_hash.strip())
    ):
        return CufeVerificationResult(
            is_valid=False,
            error_code="invalid_input",
            error_message="Missing or invalid CUFE/CUDE input or expected hash.",
        )

    try:
        canonical = build_canonical_string(inp)
    except (InvalidOperation, ValueError):
        return CufeVerificationResult(
            is_valid=False,
            error_code="invalid_input",
            error_message="Invalid monetary decimal amount.",
        )

    computed = hashlib.sha384(canonical.encode("utf-8")).hexdigest()
    is_valid = hmac.compare_digest(computed, expected_hash.strip().lower())

    return CufeVerificationResult(
        is_valid=is_valid,
        computed_hash=computed,
        algorithm="SHA-384",
        canonical_string=canonical if debug else None,
        error_code=None if is_valid else "hash_mismatch",
        error_message=None if is_valid else "Computed SHA-384 hash does not match expected_hash.",
    )
