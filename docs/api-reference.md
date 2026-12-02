# API reference

## NIT

| Operation | C# (`NitHelper`) | TypeScript | Python |
|---|---|---|---|
| Validate | `ValidateNit(nit, dv?)` | `validateNit(nit, dv?)` | `validate_nit(nit, dv=None)` |
| Calculate DV | `CalculateVerificationDigit(nit)` | `calculateVerificationDigit(nit)` | `calculate_verification_digit(nit)` |
| Normalize | `NormalizeNit(nit, format?)` | `normalizeNit(nit, format?)` | `normalize_nit(nit, format="digitsOnly")` |

Calculation accepts 1–15 clean ASCII digits and returns an integer from 0 to 9. Validation and normalization accept dots and ASCII spaces, tabs and newlines as separators. A single trailing hyphen followed by one digit supplies the embedded DV. Leading zeros are preserved. Compact output concatenates the DV and the NIT, so pass the DV separately if round-tripping the compact representation.

The result includes validity, clean NIT, calculated DV, supplied DV, a formatted value, and optional error fields. Python exposes snake_case properties and .NET exposes PascalCase properties.

| Code | Meaning |
|---|---|
| `invalid_nit` | Input failed the NIT or embedded-DV format check |
| `invalid_dv` | The explicit verification digit is outside 0–9 or is not an integer |
| `dv_mismatch` | The supplied digit differs from the calculated one or the explicit and embedded digits disagree |

| Format | C# enum | Example for `000123` |
|---|---|---|
| `digitsOnly` | `DigitsOnly` | `000123` |
| `withDvHyphen` | `WithDvHyphen` | `000123-8` |
| `withDvCompact` | `WithDvCompact` | `0001238` |
| `thousandsFormatted` | `ThousandsFormatted` | `000.123-8` |

Normalization uses the calculated digit. Validation should be used when a supplied digit must be checked. [Shared test vectors](../spec/contracts/nit-cases.json)
