# API reference

All three SDKs share behavioral contracts in [`spec/contracts`](../spec/contracts) and monetary decimal semantics ([ADR 0002](adr/0002-decimal-money.md)).

## NIT

| Operation | C# (`NitHelper`) | TypeScript | Python |
|---|---|---|---|
| Validate | `ValidateNit(nit, dv?)` | `validateNit(nit, dv?)` | `validate_nit(nit, dv=None)` |
| Calculate DV | `CalculateVerificationDigit(nit)` | `calculateVerificationDigit(nit)` | `calculate_verification_digit(nit)` |
| Normalize | `NormalizeNit(nit, format?)` | `normalizeNit(nit, format?)` | `normalize_nit(nit, format="digitsOnly")` |

## CUFE / CUDE & QR

| Operation | C# (`CufeHelper`) | TypeScript | Python |
|---|---|---|---|
| Parse QR | `ParseQrUrl(qrString)` | `parseQrUrl(qrString)` | `parse_qr_url(qr_string)` |
| Build URL | `BuildVerificationUrl(cufe)` | `buildVerificationUrl(cufe)` | `build_verification_url(cufe)` |
| Verify CUFE/CUDE | `VerifyCufeOrCude(input, expectedHash)` | `verifyCufeOrCude(input, expectedHash, options?)` | `verify_cufe_or_cude(inp, expected_hash, debug=False)` |

Per Decision D1, CUFE and CUDE use **SHA-384 only** (`CUFE-SHA384` / `CUDE-SHA384`). Non-HTTPS or non-DIAN QR hosts return `untrusted_qr_host` while still exposing parsed fields when safe.

## XML UBL 2.1

| Operation | C# (`DianXmlHelper`) | TypeScript | Python |
|---|---|---|---|
| Validate structure | `ValidateXmlStructure(xmlContent)` | `validateXmlStructure(xmlContent)` | `validate_xml_structure(xml_content)` |
| Parse document | `ParseDianXml(xmlContent)` | `parseDianXml(xmlContent)` | `parse_dian_xml(xml_content)` |
| Extract taxes | `ExtractTaxesBreakdown(xmlOrDoc)` | `extractTaxesBreakdown(xmlOrDoc)` | `extract_taxes_breakdown(xml_or_doc)` |
| Extract payment & refs | `ExtractPaymentAndRefs(xmlOrDoc)` | `extractPaymentAndRefs(xmlOrDoc)` | `extract_payment_and_refs(xml_or_doc)` |

All XML parsers enforce [ADR 0003](adr/0003-xml-hardening.md): DTD/ENTITY declarations are prohibited, external network resolution is disabled, and size/depth limits are enforced.

## Catalogs

| Operation | C# (`CatalogHelper`) | TypeScript | Python |
|---|---|---|---|
| Lookup code | `LookupCatalogCode(catalog, code)` | `lookupCatalogCode(catalog, code)` | `lookup_catalog_code(catalog, code)` |

Catalogs are generated from `spec/catalogs/*.json` via `scripts/gen-catalogs.py`.

## Security

| Operation | C# (`SignatureHelper`) | TypeScript | Python |
|---|---|---|---|
| Verify signature & cert | `VerifyOfficialSigningCertificates(xmlContent)` | `verifyOfficialSigningCertificates(xmlContent)` | `verify_official_signing_certificates(xml_content)` |

Verifies `ds:Signature` root binding (anti-wrapping), allowed RSA-SHA256/384/512 and SHA-256/384/512 algorithms, C14N digests, `SignatureValue`, and certificate validity window at document `IssueDate`. Chain trust is opt-in.

## Batch

| Operation | C# (`BatchHelper`) | TypeScript | Python |
|---|---|---|---|
| Audit batch | `BatchValidateInvoices(inputs, options?)` | `batchValidateInvoices(inputs, options?)` | `batch_validate_invoices(inputs, options=None)` |

Supports XML strings, file paths, and bounded ZIP archives (rejecting zip-slip paths, nested ZIPs, and excessive compression ratios).

## Portal (Deferred — ADR 0004)

| Operation | C# (`PortalHelper`) | TypeScript | Python |
|---|---|---|---|
| CUFE lookup | `StartCufeLookup` / `CompleteCufeLookup` | `startCufeLookup` / `completeCufeLookup` | `start_cufe_lookup` / `complete_cufe_lookup` |
| RUT lookup | `StartRutStatusLookup` / `CompleteRutStatusLookup` | `startRutStatusLookup` / `completeRutStatusLookup` | `start_rut_status_lookup` / `complete_rut_status_lookup` |
| Public download | `DownloadPublicXmlOrPdfByCufe(token, cufe)` | `downloadPublicXmlOrPdfByCufe(token, cufe)` | `download_public_xml_or_pdf_by_cufe(token, cufe)` |
