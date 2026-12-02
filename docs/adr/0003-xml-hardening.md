# ADR 0003 · XML hardening across SDKs

**Status** Accepted (Decision D4, 2026-12-02)

## Context

UBL 2.1 documents (`Invoice`, `CreditNote`, `DebitNote`, `AttachedDocument`) may come from untrusted external senders or public portals. XML parsers must defend against XXE, Billion Laughs entity expansion, external schema/DTD fetches, deep recursion DoS, and namespace-prefix spoofing.

## Decision

All three SDKs enforce uniform defense-in-depth rules before and during XML parsing:

1. **Pre-scan rejection**: Reject any XML payload containing `<!DOCTYPE` or `<!ENTITY` (case-insensitive) prior to invoking the XML parser, returning `invalid_xml`.
2. **Parser configuration**:
   - **.NET**: `XmlReaderSettings` with `DtdProcessing = DtdProcessing.Prohibit` and `XmlResolver = null`.
   - **Python**: `lxml.etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=False, dtd_validation=False, load_dtd=False)`.
   - **Node.js**: Custom bounded XML parser with entity expansion disabled (only standard XML 1.0 predefined entities `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;` and numeric character references) and zero external resolution.
3. **Resource bounds**: Enforce configurable maximum input byte length (default `10 MiB`) and maximum element nesting depth (default `64` levels).
4. **Namespace-aware resolution**: Elements are matched strictly by UBL 2.1 / DIAN namespace URI (e.g. `urn:oasis:names:specification:ubl:schema:xsd:Invoice-2`, `urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2`, `urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2`), never by hardcoded prefix (`cbc:`, `cac:`).

## Consequences

- Malicious or malformed negative XML fixtures fail fast with `invalid_xml` across all SDKs without memory blowup or network calls.
