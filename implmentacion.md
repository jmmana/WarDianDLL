# Implementación de los 48 Issues de WarDianDLL

Este documento detalla la implementación realizada para los **48 issues** (`#1` al `#48`) del repositorio `jmmana/WarDianDLL`, siguiendo las decisiones arquitectónicas validadas en el issue `#48` (D1–D10) y los contratos compartidos entre los tres SDKs (**.NET**, **Node.js/TypeScript** y **Python**).

> **Nota sobre verificación en este entorno:** En el contenedor actual están disponibles **Node.js 22**, **Python 3.11** y **OpenSSL**, por lo que toda la suite de Node.js (Vitest + TypeScript + tsup), los generadores de fixtures/catálogos, las pruebas de scripts Python y el servidor HTTP fueron ejecutados y verificados en vivo. Los paquetes **.NET** y las pruebas **pytest** con dependencias externas (`pydantic`, `lxml`, `httpx`, `cryptography`, `signxml`) se implementaron manteniendo paridad total y se validaron sintácticamente, quedando listos para ejecutarse en los runners de CI.

---

## Decisiones transversales (#48)

- **#48 — Decision log: validated architecture decisions (`D1`–`D10`)**:
  - **D1**: CUFE y CUDE usan exclusivamente **SHA-384** (`CUFE-SHA384` / `CUDE-SHA384`).
  - **D2 / D3**: El flujo de Portal (`M6`) quedó **diferido** fuera de `0.1.0` tras el análisis de Cloudflare Turnstile; se agregó `BuildVerificationUrl` offline en el módulo CUFE/QR y el módulo Portal quedó implementado contra transportes inyectables y respuestas mock sanitizadas según [ADR 0004](docs/adr/0004-portal-access-spike.md).
  - **D4**: Endurecimiento uniforme XML (pre-escaneo que rechaza `<!DOCTYPE`/`<!ENTITY>`, resolución externa deshabilitada, límites de tamaño/profundidad y lectura por URI de namespace) documentado en [ADR 0003](docs/adr/0003-xml-hardening.md).
  - **D5**: Representación monetaria sin floats binarios (`decimal` en .NET, `Decimal` en Python, strings decimales + aritmética escalada con `BigInt` en Node.js), documentada en [ADR 0002](docs/adr/0002-decimal-money.md).
  - **D6 / D7**: Verificación de firma XMLDSig/XAdES-EPES con validación de raíz (anti-wrapping), digest C14N, `SignatureValue` y vigencia del certificado a la fecha del documento; confianza en CAs opt-in y dependencias criptográficas opcionales en Python (`[crypto]`).
  - **D8 / D9 / D10**: Datos 100% sintéticos verificados con `openssl dgst -sha384`, inglés como idioma principal con tabla espejo en `README.es.md` y `RepositoryUrl` corregido a `https://github.com/jmmana/WarDianDLL`.

---

## M1 Foundation (`#1`–`#7`, `#48`)

- **#1 — `[spec] Core models and error-code contract`**:
  - Se crearon los 6 esquemas JSON Schema (draft 2020-12) en `spec/contracts/schemas/` (`dian-document.schema.json`, `captcha-challenge.schema.json`, `qr-data.schema.json`, `tax-breakdown.schema.json`, `payment-and-refs.schema.json`, `batch-report.schema.json`).
  - Se definió el registro estable de códigos de error en `spec/contracts/error-codes.json`.
  - Se redactaron `docs/adr/0002-decimal-money.md` y `docs/adr/0003-xml-hardening.md`.
- **#2 — `[.NET] Core models and typed errors`**:
  - Implementado en `packages/dotnet/src/WarlockCode.DianHelper/Core/CoreModels.cs` (`DianDocument`, `DianSupplier`, `DianCustomer`, `DianTotals`, `DianTaxEntry`, `DianPayment`, `DianLineItem`, `DianValidation`, `CaptchaChallenge`, `DianErrorCodes`, `DianException`) preservando compatibilidad con `NitHelper`.
- **#3 — `[Node.js] Core models and typed errors`**:
  - Implementado en `packages/node/src/core/index.ts` (tipos estrictos, clase `DianError`, y utilidades decimales `parseDecimalScaled`, `formatDecimalScaled`, `sumDecimalStrings`, `normalizeDecimal2` basadas en `BigInt`), expuesto por `@warlockcode/dian-helper/core` y verificado en `packages/node/tests/core.test.ts`.
- **#4 — `[Python] Core models and typed errors`**:
  - Implementado en `packages/python/src/warlockcode_dian_helper/core/__init__.py` con modelos inmutables `pydantic` v2, `Decimal` y `DianError`.
- **#5 — `Parity tooling: scripts/validate-parity.py and scripts/bump-version.py`**:
  - `scripts/validate-parity.py`: verifica paridad de versiones en los tres SDKs, referencia obligatoria de todos los contratos `spec/contracts/*.json` en los tests de los tres SDKs, sincronización entre `README.md` y `README.es.md`, y presencia de todas las APIs públicas en los tres SDKs.
  - `scripts/bump-version.py`: actualiza de forma atómica `.csproj`, `packages/node/package.json`, `package.json` y `packages/python/pyproject.toml`.
  - Pruebas unitarias agregadas en `scripts/tests/test_scripts.py` (ejecutadas con `python3 -m unittest`).
- **#6 — `CI hardening`**:
  - Actualizados `.github/workflows/ci-dotnet.yml`, `.github/workflows/ci-node.yml`, `.github/workflows/ci-python.yml` con filtros de rutas (incluyendo `spec/**`), caché de dependencias, matrices (`net8.0`/`net9.0` + build `netstandard2.0`; Node `18`/`20`/`22`; Python `3.10`–`3.13`) y gates de lint/formato (`dotnet format`, `tsc --noEmit`, `ruff`, `mypy`).
  - Añadido `.github/workflows/ci-parity.yml` (ejecuta `validate-parity.py` y `dependency-review-action`) y `.github/dependabot.yml` (`nuget`, `npm`, `pip`, `github-actions`).
- **#7 — `Docs: align README/README.es/api-reference with real status`**:
  - Actualizadas las tablas de capacidades de `README.md` y `README.es.md` (15 capacidades sincronizadas, diferenciando núcleo offline implementado vs. Portal diferido según ADR 0004).
  - Completado `docs/api-reference.md` con las firmas en C#, TypeScript y Python de todos los módulos.

---

## M2 QR and hashes (`#8`–`#14`)

- **#8 — `[spec] QR and CUFE/CUDE vectors`**:
  - Creados `spec/contracts/qr-cases.json` (7 casos: URL HTTPS válida, URL-encoded CUDE, formato multilínea legado, host HTTP no confiable, campos faltantes, parámetros duplicados, payload malformado), `spec/contracts/cufe-cases.json` (8 casos: CUFE producción/habilitación, múltiples impuestos `01/04/03`, impuestos en cero, CUDE nota crédito/débito/evento RADIAN, mismatch y hash inválido, todos verificados con `openssl dgst -sha384`) y `spec/contracts/README.md` con trazabilidad al Anexo Técnico DIAN v1.9.
- **#9 — `[.NET] ParseQrUrl(qrString)`**:
  - Implementado en `CufeHelper.ParseQrUrl` y `CufeHelper.BuildVerificationUrl` (`packages/dotnet/src/WarlockCode.DianHelper/Cufe/CufeHelper.cs`).
- **#10 — `[Node.js] ParseQrUrl(qrString)`**:
  - Implementado en `parseQrUrl` y `buildVerificationUrl` (`packages/node/src/cufe/index.ts`), validado en `packages/node/tests/cufe.test.ts`.
- **#11 — `[Python] ParseQrUrl(qrString)`**:
  - Implementado en `parse_qr_url` y `build_verification_url` (`packages/python/src/warlockcode_dian_helper/cufe/__init__.py`).
- **#12 — `[.NET] VerifyCufeOrCude(input, expectedHash)`**:
  - Implementado en `CufeHelper.VerifyCufeOrCude` con SHA-384, comparación en tiempo constante y `CanonicalString` solo bajo `debug: true`.
- **#13 — `[Node.js] VerifyCufeOrCude(input, expectedHash)`**:
  - Implementado en `verifyCufeOrCude` (`node:crypto` `createHash("sha384")` + `timingSafeEqual`), validado en `packages/node/tests/cufe.test.ts`.
- **#14 — `[Python] VerifyCufeOrCude(input, expectedHash)`**:
  - Implementado en `verify_cufe_or_cude` (`hashlib.sha384` + `hmac.compare_digest`).

---

## M3 UBL 2.1 documents (`#15`–`#21`)

- **#15 — `[spec] UBL 2.1 fixtures and expected outputs`**:
  - Creados en `spec/fixtures/xml/`: `invoice_standard.xml`, `credit_note.xml`, `debit_note.xml` (con IVA, INC, ICA, bolsas `22`, ReteIVA, ReteICA, descuentos/cargos), `attached_document.xml` (con factura embebida en CDATA + `ApplicationResponse`) y 5 fixtures negativos (`malformed.xml`, `dtd_bomb.xml`, `missing_uuid.xml`, `unknown_root.xml`, `deep_nesting.xml`).
  - Documentadas las reglas de extracción y salidas esperadas en `spec/contracts/xml-expected.json`.
- **#16 — `[.NET] ParseDianXml and ValidateXmlStructure`**:
  - Implementado en `DianXmlHelper.LoadHardened`, `ValidateXmlStructure` y `ParseDianXml` (`DtdProcessing.Prohibit`, `XmlResolver = null`, límite de tamaño/profundidad y búsqueda por URI de namespace).
- **#17 — `[Node.js] ParseDianXml and ValidateXmlStructure`**:
  - Implementado en `packages/node/src/xml/index.ts` con parser XML endurecido sin dependencias externas (rechazo `<!DOCTYPE`/`<!ENTITY>`, límite 10 MiB / 64 niveles, lectura por URI de namespace y soporte de CDATA), verificado en `packages/node/tests/xml.test.ts`.
- **#18 — `[Python] ParseDianXml and ValidateXmlStructure`**:
  - Implementado en `packages/python/src/warlockcode_dian_helper/xml/__init__.py` usando `lxml.etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=False, dtd_validation=False, load_dtd=False)` más pre-escaneo y control de profundidad.
- **#19 — `[.NET] ExtractTaxesBreakdown and ExtractPaymentAndRefs`**:
  - Implementado en `DianXmlHelper.ExtractTaxesBreakdown` y `ExtractPaymentAndRefs` con reconciliación decimal y advertencias no bloqueantes.
- **#20 — `[Node.js] ExtractTaxesBreakdown and ExtractPaymentAndRefs`**:
  - Implementado en `extractTaxesBreakdown` y `extractPaymentAndRefs` (`packages/node/src/xml/index.ts`) usando suma escalada con `BigInt`.
- **#21 — `[Python] ExtractTaxesBreakdown and ExtractPaymentAndRefs`**:
  - Implementado en `extract_taxes_breakdown` y `extract_payment_and_refs` (`packages/python/src/warlockcode_dian_helper/xml/__init__.py`) con `Decimal`.

---

## M4 Catalogs (`#22`–`#25`)

- **#22 — `[spec] Catalog data format, provenance and generator`**:
  - Creados 11 catálogos fuente en `spec/catalogs/*.json` (`taxes`, `identification-types`, `payment-means`, `payment-forms`, `credit-note-concepts`, `debit-note-concepts`, `fiscal-responsibilities`, `radian-events`, `units`, `currencies`, `countries`) con metadatos `version`, `source` y `retrievedAt`.
  - Creado el generador `scripts/gen-catalogs.py` y los vectores `spec/contracts/catalog-cases.json`.
- **#23 — `[.NET] LookupCatalogCode(catalog, code)`**:
  - Generado `CatalogData.g.cs` e implementado `CatalogHelper.LookupCatalogCode` con enum `CatalogName`.
- **#24 — `[Node.js] LookupCatalogCode(catalog, code)`**:
  - Generado `catalogData.generated.ts` e implementado `lookupCatalogCode` con enum `CatalogName` (`packages/node/src/catalogs/index.ts`) y prueba de sincronización contra `spec/catalogs/*.json` en `packages/node/tests/catalogs.test.ts`.
- **#25 — `[Python] LookupCatalogCode(catalog, code)`**:
  - Generado `_data.py` e implementado `lookup_catalog_code` con `CatalogName(str, Enum)` y prueba de sincronización en `packages/python/tests/test_all_contracts.py`.

---

## M5 Signing and batch (`#26`–`#33`)

- **#26 — `[spec] Signed fixtures and negative cases for signature verification`**:
  - Creado `scripts/gen-signed-fixtures.mjs` que genera una CA temporal efímera en `/tmp` vía `openssl`, firma XMLs sintéticos en `spec/fixtures/signed/` (`valid_signed.xml`, `tampered_digest.xml`, `tampered_content.xml`, `expired_cert.xml`, `not_yet_valid_cert.xml`, `missing_signature.xml`, `wrong_ref_uri.xml`, `unsupported_algorithm.xml`, `wrapping_attack.xml`) y elimina las llaves privadas al terminar (cero llaves privadas en Git).
  - Generados los vectores en `spec/contracts/signature-cases.json`.
- **#27 — `[.NET] VerifyOfficialSigningCertificates(xmlContent)`**:
  - Implementado en `SignatureHelper` (`packages/dotnet/src/WarlockCode.DianHelper/Security/SignatureHelper.cs`) con verificación de raíz anti-wrapping, lista blanca de algoritmos SHA-256/384/512 + RSA, `SignedXml.CheckSignature` y vigencia X.509 a la fecha del documento.
- **#28 — `[Node.js] VerifyOfficialSigningCertificates(xmlContent)`**:
  - Implementado en `packages/node/src/security/index.ts` con C14N propio, `node:crypto` (`X509Certificate`, `createHash`, `createVerify`), protección anti-wrapping y trust bundle opt-in; verificado contra los 9 fixtures en `packages/node/tests/security.test.ts`.
- **#29 — `[Python] VerifyOfficialSigningCertificates(xmlContent)`**:
  - Implementado en `packages/python/src/warlockcode_dian_helper/security/__init__.py` con importación perezosa de `cryptography` y `signxml` (extra `[crypto]`), anti-wrapping y chequeo de algoritmos/fechas.
- **#30 — `[spec] Batch audit report contract and fixtures`**:
  - Creados `spec/contracts/batch-expected.json`, el generador `scripts/gen-batch-fixtures.py` y los ZIPs de prueba en `spec/fixtures/batch/` (`valid_batch.zip`, `mixed_batch.zip`, `zip_slip.zip`, `zip_bomb_ratio.zip`).
- **#31 — `[.NET] BatchValidateInvoices(inputs, options?)`**:
  - Implementado en `BatchHelper.BatchValidateInvoices` (`ZipArchive` acotado en memoria, rechazo de path traversal/zip-slip, ZIP anidados, tamaño y ratio de compresión, orden determinista).
- **#32 — `[Node.js] BatchValidateInvoices(inputs, options?)`**:
  - Implementado en `packages/node/src/batch/index.ts` con lector ZIP acotado sin escritura en disco (`node:zlib` `inflateRawSync`) y acumulación decimal `BigInt`, verificado en `packages/node/tests/batch.test.ts`.
- **#33 — `[Python] BatchValidateInvoices(inputs, options?)`**:
  - Implementado en `packages/python/src/warlockcode_dian_helper/batch/__init__.py` con `zipfile.ZipFile` acotado y acumulación con `Decimal`.

---

## M6 Portal — Diferido fuera de 0.1.0 (`#34`–`#43`)

- **#34 — `[spike] Portal access: terms, legitimate routes and go/no-go`**:
  - Documentado el análisis técnico y de términos de uso en `docs/adr/0004-portal-access-spike.md` (Cloudflare Turnstile en `catalogo-vpfe.dian.gov.co`, prohibición de evadir controles, tokens opacos cifrados/firmados con llave del llamador y TTL).
  - Creados vectores y mocks sanitizados en `spec/contracts/portal-cases.json`.
- **#35, #36, #37 — `StartCufeLookup / CompleteCufeLookup` (.NET, Node.js, Python)**:
  - Implementados en `PortalHelper.cs`, `packages/node/src/portal/index.ts` y `packages/python/src/warlockcode_dian_helper/portal/__init__.py` con transporte inyectable y tokens de sesión cifrados/autenticados (`AES-256-GCM` en Node, `AES-CBC + HMAC-SHA256` en .NET, `HMAC-SHA256` en Python) con TTL y protección contra manipulación.
- **#38, #39, #40 — `StartRutStatusLookup / CompleteRutStatusLookup` (.NET, Node.js, Python)**:
  - Implementados validando el NIT previamente con el módulo NIT y soportando los estados `ACTIVO`, `SUSPENDIDO`, `CANCELADO` y `NO INSCRITO`.
- **#41, #42, #43 — `DownloadPublicXmlOrPdfByCufe` (.NET, Node.js, Python)**:
  - Implementados validando vinculación estricta `sessionToken` ↔ `cufe`, lista blanca de `Content-Type` (`application/xml`, `text/xml`, `application/pdf`), límite de tamaño de descarga y parseo automático con `ParseDianXml`.

---

## M7 Distribution (`#44`–`#47`)

- **#44 — `Release: NuGet publishing`**:
  - Configurado `WarlockCode.DianHelper.csproj` con `RepositoryUrl` apuntando a `jmmana/WarDianDLL`, `Microsoft.SourceLink.GitHub`, símbolos `.snupkg`, `Deterministic=true` y `WarDianDLL.md` empacado; job `publish-nuget` en `.github/workflows/release-publish.yml` con smoke test de consola instalando el `.nupkg`.
- **#45 — `Release: npm publishing`**:
  - Actualizado `packages/node/package.json` con `sideEffects: false`, `exports` completo para `.`, `./core`, `./nit`, `./cufe`, `./xml`, `./catalogs`, `./security`, `./batch` y `./portal`, `tsup.config.ts` multi-entrada ESM+CJS+DTS y job `publish-npm` con `publint`, `@arethetypeswrong/cli` y smoke tests ESM/CJS desde el tarball.
- **#46 — `Release: PyPI publishing`**:
  - Configurado `packages/python/pyproject.toml` con URLs del proyecto, `ruff`, `mypy` estricto y extra `[crypto]`; job `publish-pypi` en `release-publish.yml` con Trusted Publishing (OIDC), `twine check` y smoke test de instalación en venv limpio.
- **#47 — `Release process: lockstep versioning, changelog, tag pipeline`**:
  - Creado `CHANGELOG.md` (Keep a Changelog + procedimiento de yank/rollback), compuerta previa `verify-lockstep` (`scripts/validate-parity.py`) en `.github/workflows/release-publish.yml` y generación automática de Release Notes en GitHub (`softprops/action-gh-release`).

---

## Entorno Web AI Studio (Servidor y Workbench)

- Se integró el workspace raíz (`package.json`, `tsconfig.json`, `metadata.json`, `.env.example`) y el servidor HTTP en `server.ts` + `public/index.html` escuchando en `0.0.0.0:3000` para probar en vivo las APIs de `@warlockcode/dian-helper` (NIT, Catálogos, QR, XML UBL 2.1 y vectores compartidos).
