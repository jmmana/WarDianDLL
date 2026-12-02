#!/usr/bin/env python3
"""Generate synthetic batch ZIP fixtures (including safety negative cases) in spec/fixtures/batch."""

from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[1]
XML_DIR = ROOT / "spec" / "fixtures" / "xml"
OUT_DIR = ROOT / "spec" / "fixtures" / "batch"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def main() -> None:
    invoice = (XML_DIR / "invoice_standard.xml").read_bytes()
    credit = (XML_DIR / "credit_note.xml").read_bytes()
    malformed = (XML_DIR / "malformed.xml").read_bytes()

    with zipfile.ZipFile(OUT_DIR / "valid_batch.zip", "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("01_invoice.xml", invoice)
        zf.writestr("nested/02_credit.xml", credit)
        zf.writestr("readme.txt", b"non-xml ignored entry")

    with zipfile.ZipFile(OUT_DIR / "mixed_batch.zip", "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("01_invoice.xml", invoice)
        zf.writestr("02_malformed.xml", malformed)

    with zipfile.ZipFile(OUT_DIR / "zip_slip.zip", "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("../../etc/passwd.xml", invoice)

    with zipfile.ZipFile(OUT_DIR / "zip_bomb_ratio.zip", "w", compression=zipfile.ZIP_DEFLATED) as zf:
        # Highly compressible payload (~1 MiB zeros -> ~1 KiB compressed, ratio > 500:1)
        zf.writestr("huge_zeros.xml", b" " * (1024 * 1024))

    print("Generated batch ZIP fixtures in", OUT_DIR)


if __name__ == "__main__":
    main()
