# Architecture

WarDianDLL has three independently packaged SDKs. Shared JSON vectors define observable behavior across C#, TypeScript and Python. The NIT module uses strings for identifiers, integer arithmetic for verification digits and typed results for invalid inputs.

| Layer | Responsibilities | Runtime boundary |
|---|---|---|
| Core and NIT | Shared contracts and identifier operations | Offline |
| CUFE, XML and catalogs | QR parsing, hashes, UBL document models and versioned code lookups | Offline, planned |
| Security and Batch | Signature inspection and consolidated document validation | Offline, planned |
| Portal | Public queries resumed after human CAPTCHA input | Network, planned |

UBL processing must preserve document and tax hierarchy. Invoice-level taxes belong apart from item taxes and withholdings. Monetary calculations require decimal arithmetic. The document parser should identify UBL namespaces and disable external-entity resolution. Packaging and parity checks run per SDK. [Module specification](../WarDianDLL.md)

The Portal contract binds short-lived session state to the lookup type and document or tax ID. CAPTCHA submission comes from the caller after human input. Portal errors, session expiry and DIAN responses need separate result codes.
