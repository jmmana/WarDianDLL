# ADR 0002 · Decimal money representation

**Status** Accepted (Decision D5, 2026-12-02)

## Context

Colombian tax reconciliation (`TaxTotal`, `WithholdingTaxTotal`, `LegalMonetaryTotal`, CUFE/CUDE canonical strings) requires exact cent-level arithmetic. IEEE-754 binary floating-point (`number` in JavaScript, `float` in Python, `double` in .NET) introduces rounding drift on base-10 currency amounts.

## Decision

1. **Contract format (`spec/contracts`)**: Monetary quantities and percentages are serialized as decimal strings (e.g., `"1000000.00"`, `"19.00"`).
2. **.NET**: Uses `System.Decimal` (`decimal`) internally and formats with `CultureInfo.InvariantCulture` (`.` decimal separator).
3. **Python**: Uses `decimal.Decimal` internally and serializes to decimal strings at contract boundaries.
4. **Node.js / TypeScript**: Public model properties use decimal strings, and internal arithmetic uses a `BigInt`-scaled decimal helper (no `number` arithmetic, zero extra runtime dependencies).

## Consequences

- Tax reconciliation and CUFE/CUDE canonical formatting produce identical results across C#, TypeScript, and Python.
