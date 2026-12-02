#!/usr/bin/env python3
"""Validate cross-SDK contract parity, version lockstep, and README table sync."""

from __future__ import annotations

import re
import sys
from pathlib import Path
import xml.etree.ElementTree as ET
import json

ROOT = Path(__file__).resolve().parents[1]

CONTRACT_FILES = [
    "nit-cases.json",
    "qr-cases.json",
    "cufe-cases.json",
    "xml-expected.json",
    "catalog-cases.json",
    "signature-cases.json",
    "batch-expected.json",
    "portal-cases.json",
]

SDK_TEST_DIRS = {
    "dotnet": ROOT / "packages" / "dotnet" / "tests" / "WarlockCode.DianHelper.Tests",
    "node": ROOT / "packages" / "node" / "tests",
    "python": ROOT / "packages" / "python" / "tests",
}

SDK_SRC_DIRS = {
    "dotnet": ROOT / "packages" / "dotnet" / "src" / "WarlockCode.DianHelper",
    "node": ROOT / "packages" / "node" / "src",
    "python": ROOT / "packages" / "python" / "src" / "warlockcode_dian_helper",
}

CS_APIS_TO_NODE_PY = {
    "ValidateNit": ("validateNit", "validate_nit"),
    "CalculateVerificationDigit": ("calculateVerificationDigit", "calculate_verification_digit"),
    "NormalizeNit": ("normalizeNit", "normalize_nit"),
    "ParseQrUrl": ("parseQrUrl", "parse_qr_url"),
    "VerifyCufeOrCude": ("verifyCufeOrCude", "verify_cufe_or_cude"),
    "ParseDianXml": ("parseDianXml", "parse_dian_xml"),
    "ExtractTaxesBreakdown": ("extractTaxesBreakdown", "extract_taxes_breakdown"),
    "ExtractPaymentAndRefs": ("extractPaymentAndRefs", "extract_payment_and_refs"),
    "ValidateXmlStructure": ("validateXmlStructure", "validate_xml_structure"),
    "LookupCatalogCode": ("lookupCatalogCode", "lookup_catalog_code"),
    "VerifyOfficialSigningCertificates": ("verifyOfficialSigningCertificates", "verify_official_signing_certificates"),
    "BatchValidateInvoices": ("batchValidateInvoices", "batch_validate_invoices"),
    "StartCufeLookup": ("startCufeLookup", "start_cufe_lookup"),
    "CompleteCufeLookup": ("completeCufeLookup", "complete_cufe_lookup"),
    "StartRutStatusLookup": ("startRutStatusLookup", "start_rut_status_lookup"),
    "CompleteRutStatusLookup": ("completeRutStatusLookup", "complete_rut_status_lookup"),
    "DownloadPublicXmlOrPdfByCufe": ("downloadPublicXmlOrPdfByCufe", "download_public_xml_or_pdf_by_cufe"),
}


def read_versions(root: Path = ROOT) -> dict[str, str]:
    csproj = ET.fromstring((root / "packages/dotnet/src/WarlockCode.DianHelper/WarlockCode.DianHelper.csproj").read_text(encoding="utf-8"))
    dotnet_ver = csproj.findtext("./PropertyGroup/Version") or ""
    node_pkg = json.loads((root / "packages/node/package.json").read_text(encoding="utf-8"))
    node_ver = node_pkg.get("version", "")
    pyproject_text = (root / "packages/python/pyproject.toml").read_text(encoding="utf-8")
    m = re.search(r'^version\s*=\s*"([^"]+)"', pyproject_text, re.MULTILINE)
    py_ver = m.group(1) if m else ""
    return {"dotnet": dotnet_ver, "node": node_ver, "python": py_ver}


def extract_readme_apis(readme_path: Path) -> list[tuple[str, str]]:
    rows: list[tuple[str, str]] = []
    for line in readme_path.read_text(encoding="utf-8").splitlines():
        if line.startswith("|") and "`" in line:
            parts = [p.strip() for p in line.strip("|").split("|")]
            if len(parts) >= 3 and "`" in parts[1]:
                apis = re.findall(r"`([A-Za-z0-9_]+)`", parts[1])
                status = parts[2]
                for api in apis:
                    rows.append((api, status))
    return rows


def collect_text(directory: Path) -> str:
    chunks: list[str] = []
    for file in sorted(directory.rglob("*")):
        if file.is_file() and file.suffix in {".cs", ".ts", ".py", ".csproj"}:
            chunks.append(file.read_text(encoding="utf-8", errors="ignore"))
    return "\n".join(chunks)


def validate_all(root: Path = ROOT) -> list[str]:
    errors: list[str] = []

    # 1. Version parity
    versions = read_versions(root)
    if len(set(versions.values())) != 1 or not all(versions.values()):
        errors.append(f"Version mismatch across SDKs: {versions}")

    # 2. Vector file references in tests across all three SDKs
    test_corpus = {
        sdk: collect_text(root / rel)
        for sdk, rel in (
            ("dotnet", "packages/dotnet/tests/WarlockCode.DianHelper.Tests"),
            ("node", "packages/node/tests"),
            ("python", "packages/python/tests"),
        )
    }
    for contract in CONTRACT_FILES:
        if not (root / "spec/contracts" / contract).exists():
            errors.append(f"Missing contract file: spec/contracts/{contract}")
            continue
        for sdk, corpus in test_corpus.items():
            if contract not in corpus:
                errors.append(f"Contract {contract} is not referenced in {sdk} tests")

    # 3. README.md vs README.es.md capability table parity
    en_rows = extract_readme_apis(root / "README.md")
    es_rows = extract_readme_apis(root / "README.es.md")
    en_apis = [api for api, _ in en_rows]
    es_apis = [api for api, _ in es_rows]
    if en_apis != es_apis:
        errors.append(f"README.md and README.es.md capability API lists differ: {en_apis} != {es_apis}")

    # 4. Every API in capability table exists in all three SDK sources
    src_corpus = {
        sdk: collect_text(root / rel)
        for sdk, rel in (
            ("dotnet", "packages/dotnet/src/WarlockCode.DianHelper"),
            ("node", "packages/node/src"),
            ("python", "packages/python/src/warlockcode_dian_helper"),
        )
    }
    for cs_api in en_apis:
        if cs_api not in src_corpus["dotnet"]:
            errors.append(f"API {cs_api} missing in .NET SDK")
        node_api, py_api = CS_APIS_TO_NODE_PY.get(cs_api, (cs_api, cs_api))
        if node_api not in src_corpus["node"]:
            errors.append(f"API {node_api} missing in Node.js SDK")
        if py_api not in src_corpus["python"]:
            errors.append(f"API {py_api} missing in Python SDK")

    return errors


def main() -> int:
    errors = validate_all()
    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1
    print("All cross-SDK parity, version, contract, and README checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
