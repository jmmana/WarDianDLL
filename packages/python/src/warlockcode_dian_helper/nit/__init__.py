"""Offline validation and formatting of Colombian NITs."""

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict

_WEIGHTS = (3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71)
NitFormat = Literal["digitsOnly", "withDvHyphen", "withDvCompact", "thousandsFormatted"]


class NitValidationResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    is_valid: bool
    clean_nit: str | None = None
    expected_dv: int | None = None
    provided_dv: int | None = None
    formatted: str | None = None
    error_code: str | None = None
    error_message: str | None = None


def _split(nit: str) -> tuple[str, int | None]:
    compact = re.sub(r"[. \t\r\n]", "", nit)
    match = re.fullmatch(r"([0-9]{1,15})(?:-([0-9]))?", compact)
    if match is None:
        raise ValueError("Expected 1–15 digits and an optional hyphen followed by one digit.")
    digits, dv = match.groups()
    return digits, int(dv) if dv is not None else None


def calculate_verification_digit(nit: str) -> int:
    if re.fullmatch(r"[0-9]{1,15}", nit) is None:
        raise ValueError("Expected 1–15 ASCII digits.")
    remainder = sum(int(digit) * weight for digit, weight in zip(reversed(nit), _WEIGHTS)) % 11
    return remainder if remainder < 2 else 11 - remainder


def validate_nit(nit: str, dv: int | None = None) -> NitValidationResult:
    try:
        digits, embedded = _split(nit)
    except ValueError as error:
        return NitValidationResult(is_valid=False, error_code="invalid_nit", error_message=str(error))
    expected = calculate_verification_digit(digits)
    supplied = dv if dv is not None else embedded
    code = message = None
    if dv is not None and (type(dv) is not int or not 0 <= dv <= 9):
        code, message = "invalid_dv", "Expected one digit."
        supplied = None
    elif (embedded is not None and embedded != supplied) or (
        supplied is not None and supplied != expected
    ):
        code, message = "dv_mismatch", "The provided verification digit does not match."
    return NitValidationResult(
        is_valid=code is None, clean_nit=digits, expected_dv=expected,
        provided_dv=supplied, formatted=f"{digits}-{expected}", error_code=code, error_message=message,
    )


def normalize_nit(nit: str, format: NitFormat = "digitsOnly") -> str:
    digits, _ = _split(nit)
    if format == "digitsOnly":
        return digits
    dv = calculate_verification_digit(digits)
    if format == "withDvHyphen":
        return f"{digits}-{dv}"
    if format == "withDvCompact":
        return f"{digits}{dv}"
    if format == "thousandsFormatted":
        groups = [digits[max(0, end - 3):end] for end in range(len(digits), 0, -3)]
        return ".".join(reversed(groups)) + f"-{dv}"
    raise ValueError("Unknown NIT format.")
