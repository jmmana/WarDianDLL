# ADR 0004 · Portal access spike, terms, and session contract

**Status** Accepted — Portal lookups deferred out of 0.1.0 (Decisions D2 & D3, #34)

## Context

Original `WarDianDLL.md` sections 4.13–4.15 proposed a two-step stateless CAPTCHA flow (`StartCufeLookup`/`CompleteCufeLookup`, `StartRutStatusLookup`/`CompleteRutStatusLookup`, and `DownloadPublicXmlOrPdfByCufe`) returning an image CAPTCHA (`imageBase64`) for a human to solve.

## Investigation findings

1. **Public DIAN Document Portal (`catalogo-vpfe.dian.gov.co`)**:
   - Search and detail endpoints (`/document/searchqr?documentkey=<cufe>`) are protected by **Cloudflare Turnstile**, not a simple downloadable image CAPTCHA.
   - Direct automated scraping or bypassing Turnstile is fragile, unreliable, and contrary to acceptable-use controls.
2. **Public RUT Status Query (`muisca.dian.gov.co`)**:
   - Uses dynamic server session cookies, ASP.NET/JSF anti-forgery hidden fields, and interactive challenge protections subject to rate limits and session affinity.
3. **Legitimate offline alternative for 0.1.0**:
   - `BuildVerificationUrl(cufe)` (shipped in the QR/CUFE module) deterministically constructs `https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=<cufe>` so host applications can open the official portal in a user's browser.
   - For automated B2B integration, callers should use DIAN's official SOAP/web services with their own habilitation/production software credentials or process user-supplied `AttachedDocument` XMLs offline.

## Decision

- **Release 0.1.0 scope**: Offline core only (Milestones M1–M5).
- **Portal module (`#34`–`#43`)**: Marked `deferred` in M6. Implemented against injectable HTTP transport + recorded/sanitized mock HTML/JSON fixtures (`spec/contracts/portal-cases.json`) and AES-256-GCM / HMAC-signed opaque `sessionToken` bound to lookup type, target identifier (`cufe` or `nit`), and `expiresAt` TTL using a **caller-supplied** encryption/signing key (never hardcoded).
- **Strict security rules**:
  - Never attempt automated CAPTCHA/Turnstile solving or bypass.
  - Never log `sessionToken`, `captchaText`, or raw NITs beyond encrypted token storage.
  - Enforce max download size, `Content-Type` allowlist (`application/xml`, `text/xml`, `application/pdf`), and strict `sessionToken` ↔ `cufe` binding on downloads.
