<div align="center">

# WarDianDLL

**Herramientas de facturación electrónica colombiana para .NET, Node.js y Python**

[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-16835B?style=for-the-badge)](LICENSE)
![Etapa](https://img.shields.io/badge/etapa-desarrollo%20inicial-234F92?style=for-the-badge)
[![.NET](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-dotnet.yml/badge.svg)](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-dotnet.yml)
[![Node.js](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-node.yml/badge.svg)](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-node.yml)
[![Python](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-python.yml/badge.svg)](https://github.com/jmmana/WarDianDLL/actions/workflows/ci-python.yml)

[English](README.md) · **Español** · [Arquitectura](docs/architecture.md) · [API](docs/api-reference.md) · [Hoja de ruta](docs/roadmap.md) · [Contribuir](CONTRIBUTING.md)

</div>

WarDianDLL es un monorepo de **WarlockCode** para integrar operaciones sobre documentos electrónicos de Colombia en ERPs, aplicaciones contables y procesos de datos. Los tres SDK comparten contratos y casos de prueba. La primera entrega cubre NIT y dígito de verificación en modo offline.

> [!NOTE]
> Los ejemplos se ejecutan desde el código fuente. Los nombres de NuGet, npm y PyPI de la tabla son los previstos para publicación.

## Funcionalidades

| Capacidad | API de referencia | Estado |
|---|---|---|
| Validar NIT con DV opcional | `ValidateNit` | Implementada |
| Calcular DV por módulo 11 | `CalculateVerificationDigit` | Implementada |
| Normalizar NIT en cuatro formatos | `NormalizeNit` | Implementada |
| Extraer campos del QR | `ParseQrUrl` | Implementada |
| Verificar CUFE o CUDE | `VerifyCufeOrCude` | Implementada |
| Leer factura, notas y contenedor UBL 2.1 | `ParseDianXml` | Implementada |
| Separar impuestos trasladados y retenciones | `ExtractTaxesBreakdown` | Implementada |
| Extraer pagos y referencias | `ExtractPaymentAndRefs` | Implementada |
| Revisar estructura mínima de XML | `ValidateXmlStructure` | Implementada |
| Consultar catálogos sin conexión | `LookupCatalogCode` | Implementada |
| Inspeccionar certificado y referencias firmadas | `VerifyOfficialSigningCertificates` | Implementada |
| Auditar lotes de XML y ZIP | `BatchValidateInvoices` | Implementada |
| Consultar CUFE/CUDE con CAPTCHA humano | `StartCufeLookup` / `CompleteCufeLookup` | Diferida (ADR 0004) |
| Consultar estado de RUT con CAPTCHA humano | `StartRutStatusLookup` / `CompleteRutStatusLookup` | Diferida (ADR 0004) |
| Descargar XML o PDF disponible por CUFE | `DownloadPublicXmlOrPdfByCufe` | Diferida (ADR 0004) |

Los nombres de la tabla usan C#. El SDK de Node usa `camelCase` y Python usa `snake_case`.

## Paquetes y compatibilidad

| Registro | Paquete previsto | Destinos |
|---|---|---|
| NuGet | `WarlockCode.DianHelper` | `netstandard2.0`, `net8.0`, `net9.0` |
| npm | `@warlockcode/dian-helper` | Node 18+, ESM y CommonJS con tipos |
| PyPI | `warlockcode-dian-helper` | Python 3.10+, Pydantic v2 y `py.typed` |

## Inicio rápido

```bash
git clone https://github.com/jmmana/WarDianDLL.git
cd WarDianDLL
```

### .NET

Desde un proyecto de consola local, agrega una referencia al proyecto `packages/dotnet/src/WarlockCode.DianHelper/WarlockCode.DianHelper.csproj`. Para compilar la solución completa usa el SDK de .NET 9.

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

Usa cadenas para preservar ceros iniciales. El DV se interpreta como parte de la entrada cuando aparece después de un guion. Un NIT sin DV pasa por la validación de formato y devuelve el DV calculado. La consulta del RUT tiene su propio flujo en la hoja de ruta.

## Arquitectura del monorepo

| Ruta | Contenido |
|---|---|
| [packages/dotnet](packages/dotnet) | Biblioteca C#, solución y pruebas |
| [packages/node](packages/node) | SDK TypeScript y configuración de empaquetado ESM/CJS |
| [packages/python](packages/python) | SDK Python tipado y pruebas |
| [spec/contracts](spec/contracts) | Casos sintéticos que ejercitan el mismo contrato en los tres SDK |
| [docs](docs) | Arquitectura, API y hoja de ruta |
| [.github/workflows](.github/workflows) | CI por SDK y flujo de publicación por etiqueta |

El núcleo offline admite entradas explícitas y se puede usar en procesos sin conectividad. El módulo Portal previsto mantiene el CAPTCHA bajo control del usuario y reanuda la misma consulta con una sesión de corta duración. Consulta las responsabilidades de cada módulo en la [especificación](WarDianDLL.md).

## Pruebas desde la raíz

```bash
dotnet test packages/dotnet/WarDianDLL.slnx -c Release
npm --prefix packages/node ci
npm --prefix packages/node test
uv run --project packages/python --extra dev pytest packages/python/tests
```

## Proyecto y licencia

Desarrollado por **WarlockCode** bajo licencia [MIT](LICENSE). La DIAN es la autoridad de referencia de los documentos y catálogos descritos. Para reportar un problema, incluye el SDK, la versión y un caso reproducible con identificadores y XML sintéticos. [Issues](https://github.com/jmmana/WarDianDLL/issues)
