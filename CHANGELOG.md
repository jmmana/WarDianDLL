# Changelog

All notable changes to WarDianDLL will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-02

### Added
- Shared JSON Schemas (`spec/contracts/schemas/`), error-code registry (`spec/contracts/error-codes.json`), and ADRs `0002`–`0004`.
- Offline NIT validation, check digit calculation, and formatting across .NET, Node.js, and Python (`nit-cases.json`).
- QR URL/payload parser (`ParseQrUrl`, `BuildVerificationUrl`) and SHA-384 CUFE/CUDE verification (`VerifyCufeOrCude`).
- Hardened UBL 2.1 XML parser (`ParseDianXml`, `ValidateXmlStructure`), tax reconciliation (`ExtractTaxesBreakdown`), and payment/reference extraction (`ExtractPaymentAndRefs`).
- Offline DIAN reference catalogs (`spec/catalogs/*.json`, `scripts/gen-catalogs.py`, `LookupCatalogCode`).
- XAdES-EPES / XMLDSig inspection (`VerifyOfficialSigningCertificates`) with anti-wrapping and throwaway-CA test fixtures.
- Bounded batch XML and ZIP auditor (`BatchValidateInvoices`).
- Deferred Portal module contracts (`StartCufeLookup`, `CompleteCufeLookup`, `StartRutStatusLookup`, `CompleteRutStatusLookup`, `DownloadPublicXmlOrPdfByCufe`) implemented against injectable transports and encrypted/signed session tokens per ADR 0004.
- Lockstep release & parity tooling (`scripts/validate-parity.py`, `scripts/bump-version.py`) and hardened CI/release workflows.

### Release & Rollback Policy
1. Bump all three SDKs in lockstep via `python3 scripts/bump-version.py <x.y.z>`.
2. Run `python3 scripts/validate-parity.py` and verify M1–M5 gates are green.
3. Push tag `v<x.y.z>` to trigger `.github/workflows/release-publish.yml`.
4. If a published package has a critical defect: deprecate/unlist on NuGet (`dotnet nuget delete`), deprecate on npm (`npm deprecate`), or yank on PyPI, then publish a patch release (`v<x.y.z+1>`).
