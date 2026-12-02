# Shared Contract Vectors & Provenance

All fixtures and vectors in `spec/` are **100% synthetic** and independently computed (Decision D8).

## Provenance

| Artifact | Standard / Authority Reference | Notes |
|---|---|---|
| `nit-cases.json` | DIAN Modulo-11 DV Algorithm | Weights `[3,7,13,17,19,23,29,37,41,43,47,53,59,67,71]` |
| `qr-cases.json` | DIAN Anexo Técnico de Factura Electrónica de Venta v1.9 (Res. 000165/2023), §QR | HTTPS URLs (`catalogo-vpfe.dian.gov.co`) + legacy multi-line key/value QR payloads |
| `cufe-cases.json` | DIAN Anexo Técnico v1.9 (Res. 000165/2023), §CUFE-SHA384 / §CUDE-SHA384 | Decision D1: SHA-384 only (`openssl dgst -sha384`). Amounts formatted with `.` and 2 decimals |
| `xml-expected.json` | OASIS UBL 2.1 + DIAN Anexo Técnico v1.9 | `UUID` wins for CUFE/CUDE; root `IssueDate`/`IssueTime` wins over `AttachedDocument` envelope dates |
| `catalog-cases.json` | DIAN Anexo Técnico v1.9, Tablas de Referencia | Generated from `spec/catalogs/*.json` via `scripts/gen-catalogs.py` |
| `signature-cases.json` | Res. 000019/2016 Annex 2 (XAdES-EPES) | Generated with throwaway test CA (`scripts/gen-signed-fixtures.py`); private keys excluded from Git |
| `batch-expected.json` | WarDianDLL Batch Audit Contract (#30) | Bounded ZIP safety & multi-document aggregation |
| `portal-cases.json` | ADR 0004 (Deferred M6 Spike #34) | Sanitized mock portal responses & HMAC/AES-GCM session vectors |
