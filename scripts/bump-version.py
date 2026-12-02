#!/usr/bin/env python3
"""Bump package versions in lockstep across .NET, Node.js, Python, and workspace root."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$")


def bump_version(new_version: str, root: Path = ROOT) -> None:
    if not SEMVER_RE.match(new_version):
        raise ValueError(f"Invalid semantic version: {new_version}")

    # .NET .csproj
    csproj_path = root / "packages/dotnet/src/WarlockCode.DianHelper/WarlockCode.DianHelper.csproj"
    csproj = csproj_path.read_text(encoding="utf-8")
    updated_csproj, count = re.subn(r"<Version>[^<]+</Version>", f"<Version>{new_version}</Version>", csproj, count=1)
    if count != 1:
        raise RuntimeError("Could not locate <Version> in .csproj")
    csproj_path.write_text(updated_csproj, encoding="utf-8")

    # Node.js package.json (+ root package.json if present)
    for pkg_rel in ("packages/node/package.json", "package.json"):
        pkg_path = root / pkg_rel
        if pkg_path.exists():
            pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
            pkg["version"] = new_version
            pkg_path.write_text(json.dumps(pkg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Python pyproject.toml
    pyproject_path = root / "packages/python/pyproject.toml"
    pyproject = pyproject_path.read_text(encoding="utf-8")
    updated_py, py_count = re.subn(
        r'^(version\s*=\s*)"[^"]+"',
        rf'\1"{new_version}"',
        pyproject,
        count=1,
        flags=re.MULTILINE,
    )
    if py_count != 1:
        raise RuntimeError("Could not locate version in pyproject.toml")
    pyproject_path.write_text(updated_py, encoding="utf-8")


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: bump-version.py <x.y.z>", file=sys.stderr)
        return 2
    bump_version(sys.argv[1])
    print(f"Updated all SDK versions to {sys.argv[1]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
