"""Deferred Portal APIs (ADR 0004) with HMAC-SHA256 sealed session tokens and injectable httpx client."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Callable, Literal
from urllib.parse import quote

import httpx
from pydantic import BaseModel, ConfigDict, Field

from ..core import CaptchaChallenge, DianDocument, DianError, DianErrorCode
from ..nit import validate_nit
from ..xml import parse_dian_xml

RutStatus = Literal["ACTIVO", "SUSPENDIDO", "CANCELADO", "NO INSCRITO"]
_ALLOWED_CT = frozenset({"application/xml", "text/xml", "application/pdf"})


class CufeLookupResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    is_valid: bool
    cufe: str
    document_status: str | None = None
    events: list[dict[str, str]] = Field(default_factory=list)
    error_code: DianErrorCode | None = None
    error_message: str | None = None


class RutStatusLookupResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    is_valid: bool
    nit: str
    status: RutStatus | None = None
    business_name: str | None = None
    error_code: DianErrorCode | None = None
    error_message: str | None = None


class PublicDownloadResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    is_valid: bool
    cufe: str
    content_type: str | None = None
    document: DianDocument | None = None
    raw_bytes: bytes | None = None
    error_code: DianErrorCode | None = None
    error_message: str | None = None


def _derive_key(secret_key: str) -> bytes:
    if not secret_key or len(secret_key.strip()) < 8:
        raise DianError("invalid_input", "Caller-supplied secret_key (min 8 chars) is required.")
    return hashlib.sha256(secret_key.encode("utf-8")).digest()


def _seal_token(payload: dict[str, str], secret_key: str) -> str:
    key = _derive_key(secret_key)
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    sig = hmac.new(key, raw, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(sig + raw).decode("ascii").rstrip("=")


def _unseal_token(token: str, secret_key: str, now: datetime) -> dict[str, str]:
    try:
        key = _derive_key(secret_key)
        padded = token + "=" * ((4 - len(token) % 4) % 4)
        blob = base64.urlsafe_b64decode(padded.encode("ascii"))
        if len(blob) < 33:
            raise DianError("session_expired", "Malformed session_token.")
        sig, raw = blob[:32], blob[32:]
        expected = hmac.new(key, raw, hashlib.sha256).digest()
        if not hmac.compare_digest(sig, expected):
            raise DianError("session_expired", "Tampered session_token.")
        data = json.loads(raw.decode("utf-8"))
        exp = datetime.fromisoformat(data["expiresAt"])
        if exp <= now:
            raise DianError("session_expired", "Portal session_token expired.")
        return data
    except DianError:
        raise
    except Exception as exc:
        raise DianError("session_expired", "Invalid session_token.") from exc


def start_cufe_lookup(
    cufe: str,
    *,
    secret_key: str,
    client: httpx.Client,
    ttl_seconds: int = 300,
    now_fn: Callable[[], datetime] | None = None,
) -> CaptchaChallenge:
    clean = cufe.strip()
    if not re.fullmatch(r"[0-9a-fA-F]{96}", clean):
        raise DianError("invalid_input", "CUFE/CUDE must be 96 hex chars.")
    now = (now_fn or (lambda: datetime.now(timezone.utc)))()
    exp = (now + timedelta(seconds=ttl_seconds)).isoformat()
    resp = client.get(f"https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey={quote(clean)}")
    if resp.status_code >= 500:
        raise DianError("portal_unavailable", "DIAN portal unavailable.")
    body = resp.json()
    token = _seal_token({"kind": "cufe", "target": clean.lower(), "expiresAt": exp}, secret_key)
    return CaptchaChallenge(
        session_token=token,
        captcha_required=bool(body.get("captchaRequired", True)),
        image_base64=body.get("imageBase64"),
        mime_type=body.get("mimeType", "image/png"),
        expires_at=exp,
    )


def complete_cufe_lookup(
    session_token: str,
    captcha_text: str,
    *,
    secret_key: str,
    client: httpx.Client,
    now_fn: Callable[[], datetime] | None = None,
) -> CufeLookupResult:
    now = (now_fn or (lambda: datetime.now(timezone.utc)))()
    try:
        sess = _unseal_token(session_token, secret_key, now)
    except DianError as exc:
        return CufeLookupResult(is_valid=False, cufe="", error_code=exc.code, error_message=str(exc))

    if sess.get("kind") != "cufe":
        return CufeLookupResult(is_valid=False, cufe="", error_code="session_expired", error_message="Wrong token kind.")

    resp = client.post(
        "https://catalogo-vpfe.dian.gov.co/document/searchqr",
        json={"documentkey": sess["target"], "captchaText": captcha_text},
    )
    if resp.status_code == 400:
        return CufeLookupResult(is_valid=False, cufe=sess["target"], error_code="captcha_rejected")
    if resp.status_code == 404:
        return CufeLookupResult(is_valid=False, cufe=sess["target"], error_code="document_not_found")
    if resp.status_code >= 500:
        return CufeLookupResult(is_valid=False, cufe=sess["target"], error_code="portal_unavailable")

    body = resp.json()
    if body.get("found") is False:
        return CufeLookupResult(is_valid=False, cufe=sess["target"], error_code="document_not_found")
    return CufeLookupResult(
        is_valid=True,
        cufe=sess["target"],
        document_status=body.get("documentStatus", "Validado"),
        events=body.get("events", []),
    )


def start_rut_status_lookup(
    nit: str,
    *,
    secret_key: str,
    client: httpx.Client,
    ttl_seconds: int = 300,
    now_fn: Callable[[], datetime] | None = None,
) -> CaptchaChallenge:
    check = validate_nit(nit)
    if not check.is_valid or not check.clean_nit:
        raise DianError(check.error_code or "invalid_nit", check.error_message or "Invalid NIT.")  # type: ignore[arg-type]
    now = (now_fn or (lambda: datetime.now(timezone.utc)))()
    exp = (now + timedelta(seconds=ttl_seconds)).isoformat()
    resp = client.get("https://muisca.dian.gov.co/WebRutMuisca/DefConsultaEstadoRUT.faces")
    if resp.status_code >= 500:
        raise DianError("portal_unavailable", "RUT portal unavailable.")
    body = resp.json()
    token = _seal_token({"kind": "rut", "target": check.clean_nit, "expiresAt": exp}, secret_key)
    return CaptchaChallenge(
        session_token=token,
        captcha_required=bool(body.get("captchaRequired", True)),
        image_base64=body.get("imageBase64"),
        mime_type=body.get("mimeType", "image/png"),
        expires_at=exp,
    )


def complete_rut_status_lookup(
    session_token: str,
    captcha_text: str,
    *,
    secret_key: str,
    client: httpx.Client,
    now_fn: Callable[[], datetime] | None = None,
) -> RutStatusLookupResult:
    now = (now_fn or (lambda: datetime.now(timezone.utc)))()
    try:
        sess = _unseal_token(session_token, secret_key, now)
    except DianError as exc:
        return RutStatusLookupResult(is_valid=False, nit="", error_code=exc.code, error_message=str(exc))

    if sess.get("kind") != "rut":
        return RutStatusLookupResult(is_valid=False, nit="", error_code="session_expired", error_message="Wrong token kind.")

    resp = client.post(
        "https://muisca.dian.gov.co/WebRutMuisca/DefConsultaEstadoRUT.faces",
        json={"nit": sess["target"], "captchaText": captcha_text},
    )
    if resp.status_code == 400:
        return RutStatusLookupResult(is_valid=False, nit=sess["target"], error_code="captcha_rejected")
    if resp.status_code >= 500:
        return RutStatusLookupResult(is_valid=False, nit=sess["target"], error_code="portal_unavailable")

    body = resp.json()
    return RutStatusLookupResult(
        is_valid=True,
        nit=sess["target"],
        status=body.get("status", "NO INSCRITO"),
        business_name=body.get("businessName"),
    )


def download_public_xml_or_pdf_by_cufe(
    session_token: str,
    cufe: str,
    *,
    secret_key: str,
    client: httpx.Client,
    max_download_bytes: int = 10 * 1024 * 1024,
    now_fn: Callable[[], datetime] | None = None,
) -> PublicDownloadResult:
    clean = cufe.strip().lower()
    now = (now_fn or (lambda: datetime.now(timezone.utc)))()
    try:
        sess = _unseal_token(session_token, secret_key, now)
    except DianError as exc:
        return PublicDownloadResult(is_valid=False, cufe=clean, error_code=exc.code, error_message=str(exc))

    if sess.get("kind") != "cufe" or sess.get("target") != clean:
        return PublicDownloadResult(is_valid=False, cufe=clean, error_code="session_expired")

    resp = client.get(f"https://catalogo-vpfe.dian.gov.co/Document/DownloadXml?trackId={quote(clean)}")
    if resp.status_code == 404:
        return PublicDownloadResult(is_valid=False, cufe=clean, error_code="document_not_found")
    if resp.status_code >= 500:
        return PublicDownloadResult(is_valid=False, cufe=clean, error_code="portal_unavailable")

    ct = resp.headers.get("content-type", "").split(";")[0].strip().lower()
    if ct not in _ALLOWED_CT:
        return PublicDownloadResult(is_valid=False, cufe=clean, content_type=ct, error_code="portal_unavailable")

    raw = resp.content
    if len(raw) > max_download_bytes:
        return PublicDownloadResult(is_valid=False, cufe=clean, content_type=ct, error_code="invalid_xml")

    if ct == "application/pdf":
        return PublicDownloadResult(is_valid=True, cufe=clean, content_type=ct, raw_bytes=raw)

    doc = parse_dian_xml(raw.decode("utf-8"))
    return PublicDownloadResult(is_valid=True, cufe=clean, content_type=ct, document=doc, raw_bytes=raw)
