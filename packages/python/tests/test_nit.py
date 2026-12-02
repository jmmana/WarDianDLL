import json
from pathlib import Path

import pytest

from warlockcode_dian_helper import normalize_nit, validate_nit

CASES = json.loads(
    (Path(__file__).resolve().parents[3] / "spec/contracts/nit-cases.json").read_text()
)


@pytest.mark.parametrize("case", CASES)
def test_shared_contract(case):
    result = validate_nit(case["nit"], case["dv"])
    assert (result.is_valid, result.expected_dv, result.clean_nit, result.error_code) == (
        case["valid"], case["expectedDv"], case["clean"], case["error"]
    )


def test_normalize_preserves_leading_zeroes():
    assert normalize_nit("000123", "thousandsFormatted") == "000.123-8"
