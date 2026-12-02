# Roadmap

| Milestone | Deliverables | Acceptance evidence |
|---|---|---|
| Repository foundation | Three package layouts, NIT APIs, shared fixtures, CI and docs | SDK tests, package builds, and consumable entry points |
| QR and document hashes | Parse QR fields and verify CUFE/CUDE | Cross-SDK reference vectors for supported document types and environments |
| UBL 2.1 documents | Invoice, credit note, debit note and attached document. Extract totals, taxes, payments and references | Synthetic namespaced XML fixtures and identical expected outputs |
| Catalogs | Tax, identification, payment, correction, responsibility and RADIAN codes | Version and provenance for each embedded catalog |
| Signing and batch | Inspect certificates and signed references. Validate XML and ZIP batches | Signed fixtures, negative cases and bounded ZIP processing |
| Portal | CUFE and RUT lookup with human CAPTCHA input, public downloads | Mock session lifecycle and verified service behavior |
| Distribution | NuGet, npm and PyPI packages | Registry setup, tagged package builds and install smoke tests |

[Full specification](../WarDianDLL.md) · [Open issues](https://github.com/jmmana/WarDianDLL/issues)
