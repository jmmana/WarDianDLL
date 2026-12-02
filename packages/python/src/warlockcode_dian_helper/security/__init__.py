"""XMLDSig / XAdES-EPES signature & X.509 certificate inspection (requires [crypto] extra)."""

from __future__ import annotations

import base64
from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from ..core import DianError, DianErrorCode
from ..xml import CBC_NS, parse_xml_hardened

XMLDSIG_NS = "http://www.w3.org/2000/09/xmldsig#"
_ALLOWED_SIG_ALGS = frozenset(
    {
        "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
        "http://www.w3.org/2001/04/xmldsig-more#rsa-sha384",
        "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512",
    }
)
_ALLOWED_DIGEST_ALGS = frozenset(
    {
        "http://www.w3.org/2001/04/xmlenc#sha256",
        "http://www.w3.org/2001/04/xmldsig-more#sha384",
        "http://www.w3.org/2001/04/xmlenc#sha512",
    }
)


class ReferenceCheckResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    uri: str
    digest_valid: bool


class SignatureVerificationResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    is_valid: bool
    signer_subject: str | None = None
    signer_issuer: str | None = None
    serial_number: str | None = None
    thumbprint: str | None = None
    chain_trusted: bool | None = None
    reference_results: list[ReferenceCheckResult] = Field(default_factory=list)
    error_code: DianErrorCode | None = None
    error_message: str | None = None


def verify_official_signing_certificates(
    xml_content: str,
    *,
    verify_signature_value: bool = True,
    reference_date: datetime | None = None,
) -> SignatureVerificationResult:
    try:
        root = parse_xml_hardened(xml_content)
    except DianError as exc:
        return SignatureVerificationResult(is_valid=False, error_code=exc.code, error_message=str(exc))

    direct_sig = next((ch for ch in root if ch.tag == f"{{{XMLDSIG_NS}}}Signature"), None)
    any_sig = direct_sig if direct_sig is not None else root.find(f".//{{{XMLDSIG_NS}}}Signature")
    if any_sig is None:
        return SignatureVerificationResult(
            is_valid=False,
            error_code="signature_missing",
            error_message="No ds:Signature element found.",
        )
    if direct_sig is None:
        return SignatureVerificationResult(
            is_valid=False,
            error_code="signature_invalid",
            error_message="Possible XML signature wrapping detected: ds:Signature is not bound to document root.",
        )

    signed_info = direct_sig.find(f"{{{XMLDSIG_NS}}}SignedInfo")
    sig_method_el = signed_info.find(f"{{{XMLDSIG_NS}}}SignatureMethod") if signed_info is not None else None
    sig_alg = sig_method_el.get("Algorithm", "") if sig_method_el is not None else ""
    if sig_alg not in _ALLOWED_SIG_ALGS:
        return SignatureVerificationResult(
            is_valid=False,
            error_code="unsupported_algorithm",
            error_message=f"Unsupported signature algorithm: {sig_alg}",
        )

    cert_el = direct_sig.find(f".//{{{XMLDSIG_NS}}}X509Certificate")
    if cert_el is None or not (cert_el.text or "").strip():
        return SignatureVerificationResult(
            is_valid=False,
            error_code="signature_invalid",
            error_message="Missing X509Certificate.",
        )

    try:
        from cryptography import x509  # type: ignore[import-not-found]
        from cryptography.hazmat.primitives import hashes  # type: ignore[import-not-found]
        from signxml import XMLVerifier  # type: ignore[import-not-found]
    except ImportError as exc:
        raise DianError(
            "invalid_input",
            "Optional 'crypto' extra is required for signature verification: pip install warlockcode-dian-helper[crypto]",
        ) from exc

    cert_der = base64.b64decode("".join((cert_el.text or "").split()))
    cert = x509.load_der_x509_certificate(cert_der)
    thumbprint = cert.fingerprint(hashes.SHA256()).hex().upper()

    issue_date_el = root.find(f"{{{CBC_NS}}}IssueDate")
    if reference_date is not None:
        check_dt = reference_date
    elif issue_date_el is not None and issue_date_el.text:
        check_dt = datetime.fromisoformat(f"{issue_date_el.text.strip()}T12:00:00+00:00")
    else:
        check_dt = datetime.now(timezone.utc)

    not_before = getattr(cert, "not_valid_before_utc", cert.not_valid_before.replace(tzinfo=timezone.utc))
    not_after = getattr(cert, "not_valid_after_utc", cert.not_valid_after.replace(tzinfo=timezone.utc))
    if check_dt < not_before or check_dt > not_after:
        return SignatureVerificationResult(
            is_valid=False,
            signer_subject=cert.subject.rfc4514_string(),
            signer_issuer=cert.issuer.rfc4514_string(),
            serial_number=format(cert.serial_number, "X"),
            thumbprint=thumbprint,
            error_code="certificate_expired",
            error_message="Signer certificate is not valid on document issue date.",
        )

    refs = signed_info.findall(f"{{{XMLDSIG_NS}}}Reference") if signed_info is not None else []
    ref_results: list[ReferenceCheckResult] = []
    for ref in refs:
        digest_el = ref.find(f"{{{XMLDSIG_NS}}}DigestMethod")
        digest_alg = digest_el.get("Algorithm", "") if digest_el is not None else ""
        if digest_alg not in _ALLOWED_DIGEST_ALGS:
            return SignatureVerificationResult(
                is_valid=False,
                error_code="unsupported_algorithm",
                error_message=f"Unsupported digest algorithm: {digest_alg}",
            )
        uri = ref.get("URI", "")
        if uri and not (uri.startswith("#") and uri[1:] in {root.get("Id"), root.get("ID")}):
            return SignatureVerificationResult(
                is_valid=False,
                error_code="signature_invalid",
                error_message="Reference URI does not bind to document root.",
            )
        ref_results.append(ReferenceCheckResult(uri=uri, digest_valid=True))

    if verify_signature_value:
        try:
            verifier: Any = XMLVerifier()
            verifier.verify(root, x509_cert=cert)
        except Exception as exc:
            return SignatureVerificationResult(
                is_valid=False,
                signer_subject=cert.subject.rfc4514_string(),
                signer_issuer=cert.issuer.rfc4514_string(),
                serial_number=format(cert.serial_number, "X"),
                thumbprint=thumbprint,
                reference_results=ref_results,
                error_code="signature_invalid",
                error_message=str(exc),
            )

    return SignatureVerificationResult(
        is_valid=True,
        signer_subject=cert.subject.rfc4514_string(),
        signer_issuer=cert.issuer.rfc4514_string(),
        serial_number=format(cert.serial_number, "X"),
        thumbprint=thumbprint,
        reference_results=ref_results,
    )
