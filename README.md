<div align="center">

# WarDianDLL

**Colombian electronic invoicing tools for .NET, Node.js, and Python**

[![MIT license](https://img.shields.io/badge/license-MIT-16835B?style=for-the-badge)](LICENSE)
![Stage](https://img.shields.io/badge/stage-early%20development-234F92?style=for-the-badge)
[![.NET](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-dotnet.yml/badge.svg)](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-dotnet.yml)
[![Node.js](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-node.yml/badge.svg)](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-node.yml)
[![Python](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-python.yml/badge.svg)](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-python.yml)

**English** · [Español](README.es.md) · [Architecture](docs/architecture.md) · [API](docs/api-reference.md) · [Roadmap](docs/roadmap.md) · [Contributing](CONTRIBUTING.md)

</div>

WarDianDLL is a **WarlockCode** monorepo for integrating Colombian electronic documents into ERP systems, accounting applications, and data pipelines. Three SDKs share behavioral contracts and test vectors. The initial implementation covers offline Colombian tax ID (NIT) and check digit (DV) operations.

> [!NOTE]
> Run the examples from source. The registry package names below are the intended publication names.

## Capabilities

| Capability | Reference API | Status |
|---|---|---|
| Validate NIT and optional DV | `ValidateNit` | Implemented |
| Calculate the modulo-11 check digit | `CalculateVerificationDigit` | Implemented |
| Normalize NIT into four formats | `NormalizeNit` | Implemented |
| Parse invoicing QR data | `ParseQrUrl` | Implemented |
| Verify CUFE/CUDE document hashes | `VerifyCufeOrCude` | Implemented |
| Parse UBL 2.1 invoices, notes, and envelopes | `ParseDianXml` | Implemented |
| Extract taxes and withholdings | `ExtractTaxesBreakdown` | Implemented |
| Extract payment data and document references | `ExtractPaymentAndRefs` | Implemented |
| Check required XML structure | `ValidateXmlStructure` | Implemented |
| Look up offline DIAN catalogs | `LookupCatalogCode` | Implemented |
| Inspect certificates and signed XML references | `VerifyOfficialSigningCertificates` | Implemented |
| Audit XML and ZIP batches | `BatchValidateInvoices` | Implemented |
| Look up CUFE/CUDE with human CAPTCHA input | `StartCufeLookup` / `CompleteCufeLookup` | Deferred (ADR 0004) |
| Look up RUT status with human CAPTCHA input | `StartRutStatusLookup` / `CompleteRutStatusLookup` | Deferred (ADR 0004) |
| Download available public XML or PDF by CUFE | `DownloadPublicXmlOrPdfByCufe` | Deferred (ADR 0004) |

API names above use C# casing. Node.js uses `camelCase`, and Python uses `snake_case`.

## Packages and compatibility

| Registry | Planned package | Targets |
|---|---|---|
| NuGet | `WarlockCode.DianHelper` | `netstandard2.0`, `net8.0`, `net9.0` |
| npm | `@warlockcode/dian-helper` | Node 18+, ESM and CommonJS with type declarations |
| PyPI | `warlockcode-dian-helper` | Python 3.10+, Pydantic v2, `py.typed` |

## Quick start

```bash
git clone https://github.com/jmmana/WarDianDLL.git
cd WarDianDLL
```

### .NET

Add a project reference to `packages/dotnet/src/WarlockCode.DianHelper/WarlockCode.DianHelper.csproj` from a local console project. Use the .NET 9 SDK to test the full solution.

```csharp
using WarlockCode.DianHelper.Nit;

var result = NitHelper.ValidateNit("000.123-8");
Console.WriteLine(result.IsValid);    // True
Console.WriteLine(result.ExpectedDv); // 8
Console.WriteLine(NitHelper.NormalizeNit("000123", NitFormat.WithDvHyphen)); // 000123-8
```

### Node.js

```bash
cd packages/node
npm ci
npm run build
node --input-type=module -e 'import { validateNit } from "./dist/index.js"; console.log(validateNit("000.123-8"))'
```

```javascript
import { validateNit, normalizeNit } from "./dist/index.js";
validateNit("000.123-8").isValid; // true
normalizeNit("000123", "withDvHyphen"); // "000123-8"
```

### Python

```bash
cd packages/python
uv run python
```

```python
from warlockcode_dian_helper import normalize_nit, validate_nit

assert validate_nit("000.123-8").is_valid
assert normalize_nit("000123", "withDvHyphen") == "000123-8"
```

Use strings to preserve leading zeros. A hyphen explicitly separates an embedded DV. When no DV is supplied, validation checks the input format and returns the calculated digit. RUT registration lookup is a separate roadmap item.

## Repository layout

| Path | Contents |
|---|---|
| [packages/dotnet](packages/dotnet) | C# library, solution, and tests |
| [packages/node](packages/node) | TypeScript SDK and ESM/CJS packaging |
| [packages/python](packages/python) | Typed Python SDK and tests |
| [spec/contracts](spec/contracts) | Synthetic test vectors shared by the three SDKs |
| [docs](docs) | Architecture, API reference, and roadmap |
| [.github/workflows](.github/workflows) | SDK checks and tag-triggered release workflow |

The offline core takes explicit inputs and works without network access. The planned Portal module will let applications display a CAPTCHA for a person to solve and resume the same query using short-lived state. See the [project specification](WarDianDLL.md) for the full scope.

## Run the tests

```bash
dotnet test packages/dotnet/WarDianDLL.slnx -c Release
npm --prefix packages/node ci
npm --prefix packages/node test
uv run --project packages/python --extra dev pytest packages/python/tests
```

## Project and license

Developed by **WarlockCode** under the [MIT license](LICENSE). DIAN is the Colombian authority referenced by the document formats and catalogs. When reporting a problem, include the SDK, its version, and a reproducible example with synthetic identifiers and XML. [Issues](https://github.com/jmmana/WarDianDLL/issues)
