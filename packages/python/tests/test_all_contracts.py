import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest

from warlockcode_dian_helper import (
    BatchInputItem,
    CufeTaxAmount,
    CufeVerificationInput,
    batch_validate_invoices,
    complete_cufe_lookup,
    complete_rut_status_lookup,
    download_public_xml_or_pdf_by_cufe,
    extract_payment_and_refs,
    extract_taxes_breakdown,
    lookup_catalog_code,
    parse_dian_xml,
    parse_qr_url,
    start_cufe_lookup,
    start_rut_status_lookup,
    validate_xml_structure,
    verify_cufe_or_cude,
    verify_official_signing_certificates,
)
from warlockcode_dian_helper.catalogs._data import CATALOG_DATA

SPEC_DIR = Path(__file__).resolve().parents[3] / "spec"


def _load_contract(name: str):
    return json.loads((SPEC_DIR / "contracts" / name).read_text(encoding="utf-8"))


def test_error_codes_contract():
    codes = _load_contract("error-codes.json")
    assert len(codes["codes"]) >= 20


@pytest.mark.parametrize("case", _load_contract("qr-cases.json"))
def test_qr_contract(case):
    res = parse_qr_url(case["input"])
    assert res.is_valid == case["isValid"]
    assert res.error_code == case["errorCode"]
    assert res.num_fac == case["expected"]["numFac"]
    assert res.cufe == case["expected"]["cufe"]
    assert res.verification_url == case["expected"]["verificationUrl"]


@pytest.mark.parametrize("case", _load_contract("cufe-cases.json"))
def test_cufe_contract(case):
    inp = case["input"]
    res = verify_cufe_or_cude(
        CufeVerificationInput(
            document_type=inp["documentType"],
            environment=inp["environment"],
            number=inp["number"],
            issue_date=inp["issueDate"],
            issue_time=inp["issueTime"],
            subtotal_amount=inp["subtotalAmount"],
            taxes=[CufeTaxAmount(code=t["code"], amount=t["amount"]) for t in inp["taxes"]],
            total_amount=inp["totalAmount"],
            supplier_nit=inp["supplierNit"],
            customer_id=inp["customerId"],
            secret_key=inp["secretKey"],
        ),
        case["expectedHash"],
        debug=True,
    )
    assert res.is_valid == case["expectedValid"]
    assert res.error_code == case["expectedErrorCode"]


@pytest.mark.parametrize("case", _load_contract("xml-expected.json")["fixtures"])
def test_xml_contract(case):
    xml_text = (SPEC_DIR / "fixtures" / "xml" / case["file"]).read_text(encoding="utf-8")
    st = validate_xml_structure(xml_text)
    assert st.is_valid == case["structure"]["isValid"]
    assert st.error_code == case["structure"]["errorCode"]
    if st.is_valid and "document" in case:
        doc = parse_dian_xml(xml_text)
        assert doc.number == case["document"]["number"]
        tb = extract_taxes_breakdown(doc)
        pr = extract_payment_and_refs(xml_text)
        assert tb is not None and pr is not None


@pytest.mark.parametrize("case", _load_contract("catalog-cases.json"))
def test_catalog_contract(case):
    res = lookup_catalog_code(case["catalog"], case["code"])
    assert res.found == case["found"]
    assert res.name == case["expectedName"]
    assert res.error_code == case["errorCode"]


def test_catalog_embed_in_sync():
    for file in (SPEC_DIR / "catalogs").glob("*.json"):
        raw = json.loads(file.read_text(encoding="utf-8"))
        assert CATALOG_DATA[raw["catalog"]] == raw


@pytest.mark.parametrize("case", _load_contract("signature-cases.json"))
def test_signature_contract(case):
    xml_text = (SPEC_DIR / "fixtures" / "signed" / case["file"]).read_text(encoding="utf-8")
    res = verify_official_signing_certificates(xml_text)
    assert res.is_valid == case["isValid"]
    assert res.error_code == case["errorCode"]


@pytest.mark.parametrize("case", _load_contract("batch-expected.json")["cases"])
def test_batch_contract(case):
    inputs = (
        [BatchInputItem(kind="file", path=str(SPEC_DIR / "fixtures" / "xml" / f)) for f in case["files"]]
        if case["kind"] == "xmlList"
        else [BatchInputItem(kind="zip", path=str(SPEC_DIR / "fixtures" / "batch" / case["file"]))]
    )
    report = batch_validate_invoices(inputs)
    exp = case["expected"]
    assert report.total_documents == exp["totalDocuments"]
    assert report.valid_documents == exp["validDocuments"]
    assert report.invalid_documents == exp["invalidDocuments"]


@pytest.mark.parametrize("case", _load_contract("portal-cases.json")["cufeCases"])
def test_portal_contract(case):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET":
            return httpx.Response(case["mockStartResponse"]["status"], json=case["mockStartResponse"])
        return httpx.Response(case["mockCompleteResponse"]["status"], json=case["mockCompleteResponse"]["body"])

    client = httpx.Client(transport=httpx.MockTransport(handler))
    secret = "test-caller-secret-key-2026"
    challenge = start_cufe_lookup(case["cufe"], secret_key=secret, client=client)
    res = complete_cufe_lookup(challenge.session_token, case["captchaText"], secret_key=secret, client=client)
    assert res.is_valid == case["expectedSuccess"]
    assert res.error_code == case["expectedErrorCode"]

    # Expiry & tamper checks
    t0 = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)
    expired_res = complete_cufe_lookup(
        start_cufe_lookup(case["cufe"], secret_key=secret, client=client, ttl_seconds=60, now_fn=lambda: t0).session_token,
        "ABC",
        secret_key=secret,
        client=client,
        now_fn=lambda: t0 + timedelta(minutes=5),
    )
    assert expired_res.error_code == "session_expired"

    # RUT + download binding check
    rut_client = httpx.Client(
        transport=httpx.MockTransport(
            lambda r: httpx.Response(200, json={"status": "ACTIVO", "businessName": "WARLOCK CODE S.A.S"})
        )
    )
    rut_ch = start_rut_status_lookup("900.123.456-8", secret_key=secret, client=rut_client)
    rut_res = complete_rut_status_lookup(rut_ch.session_token, "ABC", secret_key=secret, client=rut_client)
    assert rut_res.status == "ACTIVO"

    dl_xml = (SPEC_DIR / "fixtures" / "xml" / "attached_document.xml").read_text(encoding="utf-8")
    dl_client = httpx.Client(
        transport=httpx.MockTransport(
            lambda r: httpx.Response(200, text=dl_xml, headers={"content-type": "application/xml"})
        )
    )
    dl_res = download_public_xml_or_pdf_by_cufe(challenge.session_token, case["cufe"], secret_key=secret, client=dl_client)
    assert dl_res.is_valid
    assert dl_res.document is not None
