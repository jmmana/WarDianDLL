# WarDianDLL — Especificación Completa, Arquitectura y Guía de Implementación

> **Repositorio:** `WarDianDLL`
> **Marca / Namespace Base:** `WarlockCode.DianHelper.*`
> **Registros Objetivo:** NuGet (.NET) · npm (Node.js / TypeScript) · PyPI (Python)
> **Licencia Sugerida:** MIT

---

## 1. Visión General del Proyecto

**WarDianDLL** es un monorepo multi-lenguaje que implementa la familia de librerías **`WarlockCode.DianHelper`**, diseñada para resolver operaciones técnicas de facturación electrónica, validación tributaria, parseo UBL 2.1 y consultas públicas de la **DIAN (Dirección de Impuestos y Aduanas Nacionales de Colombia)** en **C# / .NET**, **TypeScript / Node.js** y **Python**.

La arquitectura se divide en dos grandes bloques:
1. **Núcleo Offline (`Core`, `Nit`, `Cufe`, `Xml`, `Security`, `Catalogs`, `Batch`):** Funciones deterministas, sin dependencia de red, pensadas para validar NIT y dígitos de verificación, verificar hashes CUFE/CUDE, parsear XML UBL 2.1 (`Invoice`, `CreditNote`, `DebitNote` y `AttachedDocument`), obtener propiedades limpias como `Factura.Total`, separar impuestos y retenciones, consultar catálogos oficiales, inspeccionar firmas digitales y auditar lotes de XML.
2. **Conectores Públicos con CAPTCHA Asistido (`Portal` — Human-in-the-Loop):** Flujo *stateless* en dos pasos (`Start...` / `Complete...`) donde la librería abre sesión contra portales públicos de la DIAN, extrae el reto visual (CAPTCHA) y entrega la imagen lista al consumidor para que el usuario humano lo resuelva y la sesión continúe sin perder estado entre peticiones HTTP.

---

## 2. Identidad, Nombres y Jerarquía (`WarDianDLL` y `WarlockCode.DianHelper.*`)

### 2.1. Nombres por Tienda / Registro

| Tienda / Registro | Nombre del Paquete | Importación / Uso Principal | Versiones Objetivo |
| :--- | :--- | :--- | :--- |
| **NuGet (.NET)** | `WarlockCode.DianHelper` | `using WarlockCode.DianHelper;` | `netstandard2.0`, `net8.0`, `net9.0` |
| **npm (Node / TS)** | `@warlockcode/dian-helper` | `import { ... } from '@warlockcode/dian-helper';` | Node `>= 18` (ESM + CJS + `.d.ts`) |
| **PyPI (Python)** | `warlockcode-dian-helper` | `from warlockcode_dian_helper import ...` | Python `>= 3.10` (`py.typed` + Pydantic v2) |

### 2.2. Módulos / Funciones Internas bajo `WarlockCode.DianHelper.*`

| Módulo / Función | C# (.NET) | TypeScript / Node.js | Python | Alcance |
| :--- | :--- | :--- | :--- | :--- |
| **Core & Modelos** | `WarlockCode.DianHelper.Core` | `@warlockcode/dian-helper/core` | `warlockcode_dian_helper.core` | Modelos unificados (`DianDocument`, `CaptchaChallenge`, resultados y errores tipados). |
| **NIT** | `WarlockCode.DianHelper.Nit` | `@warlockcode/dian-helper/nit` | `warlockcode_dian_helper.nit` | Validación de NIT y DV, cálculo de DV y normalización para cruce de datos. |
| **CUFE / CUDE & QR** | `WarlockCode.DianHelper.Cufe` | `@warlockcode/dian-helper/cufe` | `warlockcode_dian_helper.cufe` | Parseo de código QR DIAN y verificación criptográfica de CUFE / CUDE. |
| **XML UBL 2.1** | `WarlockCode.DianHelper.Xml` | `@warlockcode/dian-helper/xml` | `warlockcode_dian_helper.xml` | Parseo de XML (`Invoice`, `CreditNote`, `DebitNote`, `AttachedDocument`), impuestos, pagos, referencias y chequeo estructural. |
| **Catálogos** | `WarlockCode.DianHelper.Catalogs` | `@warlockcode/dian-helper/catalogs` | `warlockcode_dian_helper.catalogs` | Diccionarios oficiales DIAN embebidos (impuestos, documentos, medios de pago, eventos RADIAN). |
| **Firma Digital** | `WarlockCode.DianHelper.Security` | `@warlockcode/dian-helper/security` | `warlockcode_dian_helper.security` | Inspección de certificados X.509 y firmas XAdES-EPES en `<ds:Signature>`. |
| **Auditoría Masiva** | `WarlockCode.DianHelper.Batch` | `@warlockcode/dian-helper/batch` | `warlockcode_dian_helper.batch` | Procesamiento en lote de listas de XML o archivos `.zip` con reporte consolidado. |
| **Portal / HITL** | `WarlockCode.DianHelper.Portal` | `@warlockcode/dian-helper/portal` | `warlockcode_dian_helper.portal` | Consultas públicas con captura de imagen CAPTCHA y reanudación con solución del usuario. |

---

## 3. Creación del Repositorio `WarDianDLL` y Estructura del Proyecto

### 3.1. Comandos para Crear el Repositorio y la Estructura

```bash
# Crear carpeta raíz del repositorio e inicializar Git
mkdir WarDianDLL
cd WarDianDLL
git init -b main

# Crear carpetas del monorepo y del proyecto interno
mkdir -p .github/workflows
mkdir -p docs/adr
mkdir -p spec/{fixtures/xml,fixtures/qr,contracts}
mkdir -p packages/dotnet/{src/WarlockCode.DianHelper,tests/WarlockCode.DianHelper.Tests}
mkdir -p packages/node/{src,tests}
mkdir -p packages/python/{src/warlockcode_dian_helper,tests}
mkdir -p scripts
```

### 3.2. Árbol Completo de Archivos

```text
WarDianDLL/
├── .github/
│   └── workflows/
│       ├── ci-dotnet.yml
│       ├── ci-node.yml
│       ├── ci-python.yml
│       └── release-publish.yml
├── docs/
│   ├── architecture.md
│   ├── api-reference.md
│   └── adr/
├── spec/
│   ├── contracts/
│   │   ├── nit-cases.json
│   │   ├── cufe-cases.json
│   │   ├── qr-cases.json
│   │   └── xml-expected.json
│   └── fixtures/
│       └── xml/
│           ├── invoice_standard.xml
│           ├── attached_document.xml
│           ├── credit_note.xml
│           └── debit_note.xml
├── packages/
│   ├── dotnet/
│   │   ├── WarDianDLL.slnx
│   │   ├── Directory.Build.props
│   │   ├── src/
│   │   │   └── WarlockCode.DianHelper/
│   │   │       ├── WarlockCode.DianHelper.csproj
│   │   │       ├── Core/
│   │   │       ├── Nit/
│   │   │       ├── Cufe/
│   │   │       ├── Xml/
│   │   │       ├── Catalogs/
│   │   │       ├── Security/
│   │   │       ├── Batch/
│   │   │       └── Portal/
│   │   └── tests/
│   │       └── WarlockCode.DianHelper.Tests/
│   ├── node/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── tsup.config.ts
│   │   ├── vitest.config.ts
│   │   ├── src/
│   │   │   ├── index.ts
│   │   │   ├── core/
│   │   │   ├── nit/
│   │   │   ├── cufe/
│   │   │   ├── xml/
│   │   │   ├── catalogs/
│   │   │   ├── security/
│   │   │   ├── batch/
│   │   │   └── portal/
│   │   └── tests/
│   └── python/
│       ├── pyproject.toml
│       ├── src/
│       │   └── warlockcode_dian_helper/
│       │       ├── __init__.py
│       │       ├── py.typed
│       │       ├── core/
│       │       ├── nit/
│       │       ├── cufe/
│       │       ├── xml/
│       │       ├── catalogs/
│       │       ├── security/
│       │       ├── batch/
│       │       └── portal/
│       └── tests/
├── scripts/
│   ├── bump-version.py
│   └── validate-parity.py
├── .gitignore
├── LICENSE
└── WarDianDLL.md
```

---

## 4. Las 15 Funciones de la Librería

### 4.1. `ValidateNit(nit, dv?)`
* **Descripción:** Limpia puntos, guiones y espacios, valida longitud y estructura numérica, y verifica que el dígito de verificación (pasado como parámetro o incluido al final del NIT) coincida con el algoritmo oficial de la DIAN.
* **Resultado (`NitValidationResult`):** `isValid`, `cleanNit`, `expectedDv`, `providedDv`, `formatted`, `errorCode`, `errorMessage`.

### 4.2. `CalculateVerificationDigit(nit)`
* **Descripción:** Calcula el dígito de verificación (`0`–`9`) de un NIT limpio utilizando los factores primos oficiales de la DIAN (`[3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71]` de derecha a izquierda, módulo 11).

### 4.3. `NormalizeNit(nit, options?)`
* **Descripción:** Genera formatos estandarizados para facilitar cruces contra bases de datos, ERPs o listados DIAN: solo dígitos sin DV (`digitsOnly`), con guion y DV (`withDvHyphen`), compacto con DV (`withDvCompact`) y formateado con puntos y guion (`thousandsFormatted`).

### 4.4. `ParseQrUrl(qrString)`
* **Descripción:** Recibe la URL o cadena del código QR impreso/embebido en el documento electrónico y extrae `NumFac`, `FecFac`, `HorFac`, `NitFac`, `DocAdq`, `ValFac`, `ValIva`, `ValOtroIm`, `ValTolFac`, `CUFE` (o `CUDE`) y `VerificationUrl`.

### 4.5. `VerifyCufeOrCude(input, expectedHash)`
* **Descripción:** Construye la cadena canónica según el tipo de documento y ambiente (`1` Producción, `2` Habilitación), calcula el hash (`SHA-384` o `SHA-256` según corresponda) y comprueba si coincide con el hash reportado en el XML.

### 4.6. `ParseDianXml(xmlContent)`
* **Descripción:** Lee un XML de la DIAN (`Invoice`, `CreditNote`, `DebitNote` o `AttachedDocument`), extrae automáticamente el documento interno y el `ApplicationResponse` cuando viene encapsulado en un `AttachedDocument`, y devuelve el modelo tipado `DianDocument` para consultar campos directamente como `factura.Total` / `factura.total` / `factura.total`.

### 4.7. `ExtractTaxesBreakdown(xmlOrDoc)`
* **Descripción:** Separa impuestos trasladados (`TaxTotal`: IVA `01`, INC `04`, ICA `03`, impuestos saludables/bolsas `22`, etc.) y retenciones (`WithholdingTaxTotal`: ReteIVA `05`, ReteFuente `06`, ReteICA `07`), detallando base gravable, porcentaje y valor.

### 4.8. `ExtractPaymentAndRefs(xmlOrDoc)`
* **Descripción:** Extrae forma de pago (contado/crédito), fecha de vencimiento, medio de pago (código DIAN) y documentos referenciados (`BillingReference` en notas crédito/débito, `OrderReference`, `DespatchDocumentReference`).

### 4.9. `ValidateXmlStructure(xmlContent)`
* **Descripción:** Valida que el XML esté bien formado, identifique el tipo de documento UBL/DIAN y contenga los nodos obligatorios mínimos (`UUID`/CUFE, emisor, receptor, totales y líneas) antes de procesarlo en sistemas contables o pipelines de datos.

### 4.10. `LookupCatalogCode(catalog, code)`
* **Descripción:** Consulta sin conexión a internet tablas oficiales de referencia DIAN: tipos de impuestos, tipos de documento de identidad, medios de pago, conceptos de corrección de notas, responsabilidades fiscales (`O-13`, `O-15`, `O-23`, `O-47`, `R-99-PN`) y eventos RADIAN (`030` a `034`).

### 4.11. `VerifyOfficialSigningCertificates(xmlContent)`
* **Descripción:** Inspecciona el nodo `<ds:Signature>` del XML, extrae el certificado X.509 del firmante, verifica vigencia en la fecha de emisión del documento y valida los hashes `DigestValue` de las referencias firmadas.

### 4.12. `BatchValidateInvoices(inputs, options?)`
* **Descripción:** Procesa en lote múltiples XMLs, rutas de archivos o un `.zip`, validando estructura, NITs, CUFE, impuestos y firma por documento, y entregando un resumen consolidado con totales agregados y detalle de errores/advertencias.

### 4.13. `StartCufeLookup(cufe)` y `CompleteCufeLookup(sessionToken, captchaText)`
* **Descripción:** Inicia la consulta pública de un CUFE/CUDE en el portal de verificación DIAN, devolviendo `sessionToken` y la imagen del CAPTCHA (`captchaBase64` / bytes) para que el usuario lo resuelva; al recibir `captchaText`, completa la consulta y devuelve el estado del documento y sus eventos RADIAN.

### 4.14. `StartRutStatusLookup(nit)` y `CompleteRutStatusLookup(sessionToken, captchaText)`
* **Descripción:** Inicia la consulta pública de estado del RUT para un NIT, entrega la imagen del CAPTCHA si el portal la solicita y, tras recibir el texto resuelto por el usuario, devuelve el estado del registro (`ACTIVO`, `SUSPENDIDO`, `CANCELADO`, `NO INSCRITO`) y datos públicos disponibles.

### 4.15. `DownloadPublicXmlOrPdfByCufe(sessionToken, cufe)`
* **Descripción:** Reutiliza la sesión validada tras resolver el CAPTCHA para descargar el XML (`AttachedDocument`) o la representación gráfica disponible en el portal público, conectándose directamente con `ParseDianXml`.

---

## 5. Modelo Unificado de Datos (`DianDocument`)

```json
{
  "documentType": "Invoice",
  "isAttachedDocument": true,
  "number": "SETP990000123",
  "prefix": "SETP",
  "consecutive": "990000123",
  "cufe": "a1b2c3d4e5f6...",
  "issueDate": "2026-12-01",
  "issueTime": "14:35:10-05:00",
  "dueDate": "2026-12-31",
  "currency": "COP",
  "environment": "Production",
  "supplier": {
    "nit": "900123456",
    "dv": "7",
    "registrationName": "WARLOCK CODE S.A.S",
    "commercialName": "WarlockCode",
    "taxLevelCodes": ["O-13", "O-23"],
    "city": "Medellín",
    "department": "Antioquia",
    "countryCode": "CO",
    "email": "facturacion@warlockcode.com"
  },
  "customer": {
    "identificationType": "31",
    "identificationNumber": "800987654",
    "dv": "2",
    "registrationName": "CLIENTE EMPRESARIAL S.A.S",
    "email": "recepcion@cliente.com"
  },
  "totals": {
    "lineExtensionAmount": 1000000.00,
    "taxExclusiveAmount": 1000000.00,
    "taxInclusiveAmount": 1190000.00,
    "allowanceTotalAmount": 0.00,
    "chargeTotalAmount": 0.00,
    "payableAmount": 1190000.00
  },
  "taxes": [
    {
      "code": "01",
      "name": "IVA",
      "taxableAmount": 1000000.00,
      "percent": 19.00,
      "taxAmount": 190000.00
    }
  ],
  "withholdings": [
    {
      "code": "06",
      "name": "ReteFuente",
      "taxableAmount": 1000000.00,
      "percent": 2.50,
      "taxAmount": 25000.00
    }
  ],
  "payment": {
    "paymentMeansId": "2",
    "paymentMeansCode": "42",
    "paymentDueDate": "2026-12-31"
  },
  "items": [
    {
      "lineNumber": 1,
      "code": "SRV-001",
      "description": "Desarrollo de software y automatización",
      "quantity": 1.0,
      "unitCode": "94",
      "unitPrice": 1000000.00,
      "lineTotal": 1000000.00,
      "taxes": [
        {
          "code": "01",
          "name": "IVA",
          "percent": 19.00,
          "taxAmount": 190000.00
        }
      ]
    }
  ],
  "dianValidation": {
    "validated": true,
    "responseCode": "02",
    "statusDescription": "Documento validado por la DIAN",
    "validationDate": "2026-12-01T14:35:12-05:00"
  }
}
```

---

## 6. Flujo CAPTCHA Asistido por Usuario (`CaptchaChallenge`)

```json
{
  "sessionToken": "eyJ0b2tlbiI6ImVuY3J5cHRlZF9zdGF0ZSJ9",
  "captchaRequired": true,
  "imageBase64": "iVBORw0KGgoAAAANSUhEUgAA...",
  "mimeType": "image/png",
  "expiresAt": "2026-12-01T19:20:00-05:00"
}
```

1. El cliente llama a `StartCufeLookup(cufe)` o `StartRutStatusLookup(nit)`.
2. La librería abre la sesión HTTP, descarga el reto visual y devuelve `CaptchaChallenge`.
3. La aplicación cliente muestra `imageBase64` en su interfaz (web, escritorio, móvil, bot o consola) y el usuario escribe el texto del CAPTCHA.
4. El cliente envía `sessionToken` y `captchaText` a `CompleteCufeLookup(sessionToken, captchaText)` o `CompleteRutStatusLookup(sessionToken, captchaText)`.
5. La librería reconstruye el estado de sesión desde `sessionToken`, envía la solución junto con la consulta y retorna el resultado tipado.

---

## 7. Archivos Base de Configuración por Tienda

### 7.1. NuGet (`packages/dotnet/src/WarlockCode.DianHelper/WarlockCode.DianHelper.csproj`)

```xml
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFrameworks>netstandard2.0;net8.0;net9.0</TargetFrameworks>
    <LangVersion>latest</LangVersion>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>

    <PackageId>WarlockCode.DianHelper</PackageId>
    <Version>0.1.0</Version>
    <Authors>WarlockCode</Authors>
    <Company>WarlockCode</Company>
    <Description>Librería para validación de NIT, CUFE/CUDE, parseo XML UBL 2.1 y consultas públicas DIAN Colombia.</Description>
    <PackageTags>dian;colombia;ubl;facturacion-electronica;cufe;nit;radian</PackageTags>
    <PackageLicenseExpression>MIT</PackageLicenseExpression>
    <RepositoryUrl>https://github.com/WarlockCode/WarDianDLL</RepositoryUrl>
    <GenerateDocumentationFile>true</GenerateDocumentationFile>
  </PropertyGroup>
</Project>
```

### 7.2. npm (`packages/node/package.json`)

```json
{
  "name": "@warlockcode/dian-helper",
  "version": "0.1.0",
  "description": "Librería para validación de NIT, CUFE/CUDE, parseo XML UBL 2.1 y consultas públicas DIAN Colombia.",
  "type": "module",
  "main": "./dist/index.cjs",
  "module": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js",
      "require": "./dist/index.cjs"
    },
    "./nit": {
      "types": "./dist/nit/index.d.ts",
      "import": "./dist/nit/index.js",
      "require": "./dist/nit/index.cjs"
    },
    "./cufe": {
      "types": "./dist/cufe/index.d.ts",
      "import": "./dist/cufe/index.js",
      "require": "./dist/cufe/index.cjs"
    },
    "./xml": {
      "types": "./dist/xml/index.d.ts",
      "import": "./dist/xml/index.js",
      "require": "./dist/xml/index.cjs"
    },
    "./portal": {
      "types": "./dist/portal/index.d.ts",
      "import": "./dist/portal/index.js",
      "require": "./dist/portal/index.cjs"
    }
  },
  "files": ["dist", "WarDianDLL.md", "LICENSE"],
  "license": "MIT",
  "dependencies": {
    "fast-xml-parser": "^4.5.0"
  },
  "devDependencies": {
    "tsup": "^8.3.0",
    "typescript": "^5.7.0",
    "vitest": "^2.1.0"
  }
}
```

### 7.3. PyPI (`packages/python/pyproject.toml`)

```toml
[build-system]
requires = ["hatchling"]
build-backend = "hatchling.build"

[project]
name = "warlockcode-dian-helper"
version = "0.1.0"
description = "Librería para validación de NIT, CUFE/CUDE, parseo XML UBL 2.1 y consultas públicas DIAN Colombia."
readme = "WarDianDLL.md"
requires-python = ">=3.10"
license = { text = "MIT" }
authors = [{ name = "WarlockCode", email = "dev@warlockcode.com" }]
keywords = ["dian", "colombia", "ubl", "cufe", "nit", "facturacion-electronica"]
dependencies = [
    "pydantic>=2.9.0",
    "lxml>=5.3.0",
    "httpx>=0.27.0"
]

[project.optional-dependencies]
crypto = ["cryptography>=43.0.0", "signxml>=4.0.0"]
dev = ["pytest>=8.3.0", "mypy>=1.13.0", "ruff>=0.7.0"]
```

---

## 8. Pipeline de Publicación (NuGet, npm y PyPI)

```yaml
name: Release and Publish

on:
  push:
    tags:
      - 'v*'

jobs:
  publish-nuget:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-dotnet@v4
        with:
          dotnet-version: '9.0.x'
      - run: dotnet test packages/dotnet/WarDianDLL.slnx -c Release
      - run: dotnet pack packages/dotnet/src/WarlockCode.DianHelper/WarlockCode.DianHelper.csproj -c Release -o ./nupkg
      - run: dotnet nuget push ./nupkg/*.nupkg --api-key ${{ secrets.NUGET_API_KEY }} --source https://api.nuget.org/v3/index.json --skip-duplicate

  publish-npm:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
          registry-url: 'https://registry.npmjs.org'
      - working-directory: packages/node
        run: npm ci && npm test && npm run build && npm publish --access public --provenance
        env:
          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}

  publish-pypi:
    runs-on: ubuntu-latest
    permissions:
      id-token: write
    steps:
      - uses: actions/checkout@v4
      - uses: astral-sh/setup-uv@v4
      - working-directory: packages/python
        run: uv run pytest && uv build && uv publish
```
