import json
import shutil
import tempfile
import unittest
from pathlib import Path
import sys

SCRIPTS_DIR = Path(__file__).resolve().parents[1]
ROOT = SCRIPTS_DIR.parent
sys.path.insert(0, str(SCRIPTS_DIR))

import importlib.util


def load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


bump_mod = load_module("bump_version", SCRIPTS_DIR / "bump-version.py")
parity_mod = load_module("validate_parity", SCRIPTS_DIR / "validate-parity.py")


class ScriptsTests(unittest.TestCase):
    def test_read_versions_matches_lockstep(self) -> None:
        versions = parity_mod.read_versions(ROOT)
        self.assertEqual(len(set(versions.values())), 1)

    def test_bump_version_updates_temp_copy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            for rel in (
                "packages/dotnet/src/WarlockCode.DianHelper/WarlockCode.DianHelper.csproj",
                "packages/node/package.json",
                "packages/python/pyproject.toml",
                "package.json",
            ):
                dst = tmp_root / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / rel, dst)

            bump_mod.bump_version("0.2.0", tmp_root)
            versions = parity_mod.read_versions(tmp_root)
            self.assertEqual(versions, {"dotnet": "0.2.0", "node": "0.2.0", "python": "0.2.0"})

    def test_bump_version_rejects_invalid_semver(self) -> None:
        with self.assertRaises(ValueError):
            bump_mod.bump_version("not-a-version", ROOT)


if __name__ == "__main__":
    unittest.main()
