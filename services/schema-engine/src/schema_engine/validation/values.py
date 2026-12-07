"""Cell values (feature 010; specs/010-table-data/contracts/data-checks.md §1, §2).

Mirrors apps/web/src/domain/data/values.ts. Values are text in PostgreSQL's input form; the
grammar here is deliberately stricter than PostgreSQL's, so a value that passes is accepted by
PostgreSQL. `key` gives a value's equality key (PostgreSQL's meaning of "equal" for the type) for
primary-key, unique and foreign-key checks; keys are only compared within one engine.
"""

import json
import re
import struct
from typing import Final

from schema_engine.model.canonical import Column, DataType

INVALID: Final = "SF-V101"
TOO_LONG: Final = "SF-V102"
OUT_OF_PRECISION: Final = "SF-V103"

_INTEGER = re.compile(r"[+-]?[0-9]+")
_DECIMAL = re.compile(r"([+-]?)([0-9]+)?(?:\.([0-9]*))?")
_FLOAT = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")
_DATE = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})")
_TIME = re.compile(r"([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{1,6}))?)?")
_OFFSET = re.compile(r"(?:Z|([+-])([0-9]{2})(?::?([0-9]{2}))?)")
_INTERVAL = re.compile(
    r"P(?:([0-9]{1,9})Y)?(?:([0-9]{1,9})M)?(?:([0-9]{1,9})W)?(?:([0-9]{1,9})D)?"
    r"(?:T(?:([0-9]{1,9})H)?(?:([0-9]{1,9})M)?(?:([0-9]{1,9})(?:\.([0-9]{1,6})[0-9]*)?S)?)?"
)
_UUID = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
_BYTEA = re.compile(r"\\x(?:[0-9a-fA-F]{2})*")
_JSONB_NUL = re.compile(r"\\u0000", re.IGNORECASE)

_INT_RANGE: Final = {
    DataType.smallint: (-(2**15), 2**15 - 1),
    DataType.integer: (-(2**31), 2**31 - 1),
    DataType.bigint: (-(2**63), 2**63 - 1),
}
_REAL_MAX: Final = 3.4028234663852886e38
_REAL_MIN_NORMAL: Final = 1.1754943508222875e-38
_DOUBLE_MIN_NORMAL: Final = 2.2250738585072014e-308
_SPECIAL_FLOATS: Final = {"nan": "NaN", "infinity": "Infinity", "-infinity": "-Infinity"}


def _days_in_month(year: int, month: int) -> int:
    if month == 2:
        leap = year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
        return 29 if leap else 28
    return 30 if month in (4, 6, 9, 11) else 31


def _date(text: str) -> tuple[int, int, int] | None:
    m = _DATE.fullmatch(text)
    if not m:
        return None
    year, month, day = int(m[1]), int(m[2]), int(m[3])
    if not (1 <= year <= 9999 and 1 <= month <= 12 and 1 <= day <= _days_in_month(year, month)):
        return None
    return year, month, day


def _time(text: str) -> int | None:
    """Microseconds since midnight (24:00 is 86,400,000,000), or None."""
    m = _TIME.fullmatch(text)
    if not m:
        return None
    hours, minutes = int(m[1]), int(m[2])
    seconds = int(m[3]) if m[3] is not None else 0
    micros = int((m[4] or "").ljust(6, "0")) if m[4] is not None else 0
    if hours == 24:
        return 86_400_000_000 if minutes == 0 and seconds == 0 and micros == 0 else None
    if hours > 23 or minutes > 59 or seconds > 59:
        return None
    return ((hours * 60 + minutes) * 60 + seconds) * 1_000_000 + micros


def _days_from_civil(year: int, month: int, day: int) -> int:
    """Days since 1970-01-01 (proleptic Gregorian), the same algorithm as the editor."""
    y = year - 1 if month <= 2 else year
    era = (y if y >= 0 else y - 399) // 400
    yoe = y - era * 400
    doy = (153 * (month + (-3 if month > 2 else 9)) + 2) // 5 + day - 1
    doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
    return era * 146_097 + doe - 719_468


def _timestamp(text: str) -> tuple[int, int, int, int] | None:
    """(year, month, day, micros) of a `date[T ]time` prefix-free match, or None."""
    if len(text) < 11 or text[10] not in "T ":
        return None
    date = _date(text[:10])
    time = _time(text[11:])
    if date is None or time is None:
        return None
    return (*date, time)


def _split_offset(text: str) -> tuple[str, int] | None:
    """`timestamp` + offset → (timestamp text, offset in seconds), or None."""
    for start in range(len(text) - 1, 9, -1):
        if text[start] in "Z+-":
            m = _OFFSET.fullmatch(text[start:])
            if not m:
                return None
            if text[start] == "Z":
                return text[:start], 0
            hours, minutes = int(m[2]), int(m[3] or "0")
            if hours > 15 or minutes > 59:
                return None
            sign = -1 if m[1] == "-" else 1
            return text[:start], sign * (hours * 3600 + minutes * 60)
    return None


def _interval_micros(text: str) -> int | None:
    m = _INTERVAL.fullmatch(text)
    if not m or not any(g is not None for g in m.groups()[:7]):
        return None
    if "T" in text and not any(g is not None for g in m.groups()[4:7]):
        return None
    years, months, weeks, days, hours, minutes, seconds = (int(g or "0") for g in m.groups()[:7])
    micros = int((m[8] or "").ljust(6, "0")) if m[8] is not None else 0
    total_days = (years * 12 + months) * 30 + weeks * 7 + days
    return ((total_days * 24 + hours) * 60 + minutes) * 60_000_000 + seconds * 1_000_000 + micros


def _decimal_parts(text: str) -> tuple[str, str, str] | None:
    """(sign, integer digits, fraction digits) of a decimal literal, or None."""
    m = _DECIMAL.fullmatch(text)
    if not m or (m[2] is None and not m[3]):
        return None
    return m[1], m[2] or "", m[3] or ""


def _float(text: str, data_type: DataType) -> float | None:
    if text.lower() in _SPECIAL_FLOATS:
        return float(_SPECIAL_FLOATS[text.lower()])
    if not _FLOAT.fullmatch(text):
        return None
    value = float(text)
    size = abs(value)
    if data_type is DataType.real:
        if size > _REAL_MAX or (size != 0 and size < _REAL_MIN_NORMAL):
            return None
        return float(struct.unpack("f", struct.pack("f", value))[0])
    if size == float("inf") or (size != 0 and size < _DOUBLE_MIN_NORMAL):
        return None
    return value


def _json(text: str) -> bool:
    def no_constants(name: str) -> object:
        raise ValueError(name)

    try:
        json.loads(text, parse_constant=no_constants)
    except ValueError:
        return False
    return True


def check(column: Column, value: str) -> str | None:
    """The check code a set, non-NULL value fails (SF-V101 - SF-V103), or None."""
    if "\x00" in value:
        return INVALID
    t = column.dataType
    if t in _INT_RANGE:
        if not _INTEGER.fullmatch(value):
            return INVALID
        low, high = _INT_RANGE[t]
        return None if low <= int(value) <= high else INVALID
    if t in (DataType.numeric, DataType.decimal):
        if value.lower() == "nan":
            return None
        parts = _decimal_parts(value)
        if parts is None:
            return INVALID
        if column.precision is None:
            return None
        scale = column.scale or 0
        integer = parts[1].lstrip("0")
        fraction = parts[2].rstrip("0")
        if len(integer) > column.precision - scale or len(fraction) > scale:
            return OUT_OF_PRECISION
        return None
    if t in (DataType.real, DataType.double_precision):
        return None if _float(value, t) is not None else INVALID
    if t is DataType.boolean:
        return None if value.lower() in ("true", "false") else INVALID
    if t in (DataType.char, DataType.varchar):
        limit = column.length if column.length is not None else (1 if t is DataType.char else None)
        return TOO_LONG if limit is not None and len(value) > limit else None
    if t is DataType.text:
        return None
    if t is DataType.date:
        return None if _date(value) is not None else INVALID
    if t is DataType.time:
        return None if _time(value) is not None else INVALID
    if t is DataType.timestamp:
        return None if _timestamp(value) is not None else INVALID
    if t is DataType.timestamptz:
        split = _split_offset(value)
        return None if split is not None and _timestamp(split[0]) is not None else INVALID
    if t is DataType.interval:
        return None if _interval_micros(value) is not None else INVALID
    if t is DataType.uuid:
        return None if _UUID.fullmatch(value) else INVALID
    if t is DataType.json:
        return None if _json(value) else INVALID
    if t is DataType.jsonb:
        return None if _json(value) and not _JSONB_NUL.search(value) else INVALID
    if t is DataType.bytea:
        return None if _BYTEA.fullmatch(value) else INVALID
    return INVALID


def key(column: Column, value: str) -> str:
    """The equality key of a valid value (data-checks.md §2)."""
    t = column.dataType
    if t in _INT_RANGE:
        return str(int(value))
    if t in (DataType.numeric, DataType.decimal):
        if value.lower() == "nan":
            return "NaN"
        parts = _decimal_parts(value)
        assert parts is not None
        sign, integer, fraction = parts[0], parts[1].lstrip("0"), parts[2].rstrip("0")
        if not integer and not fraction:
            return "0"
        return (
            ("-" if sign == "-" else "") + (integer or "0") + ("." + fraction if fraction else "")
        )
    if t in (DataType.real, DataType.double_precision):
        number = _float(value, t)
        assert number is not None
        if number != number:
            return "NaN"
        return repr(0.0 if number == 0 else number)
    if t in (DataType.boolean, DataType.uuid, DataType.bytea):
        return value.lower()
    if t is DataType.char:
        return value.rstrip(" ")
    if t is DataType.time:
        return str(_time(value))
    if t is DataType.timestamp:
        stamp = _timestamp(value)
        assert stamp is not None
        return str(_days_from_civil(*stamp[:3]) * 86_400_000_000 + stamp[3])
    if t is DataType.timestamptz:
        split = _split_offset(value)
        assert split is not None
        stamp = _timestamp(split[0])
        assert stamp is not None
        micros = _days_from_civil(*stamp[:3]) * 86_400_000_000 + stamp[3]
        return str(micros - split[1] * 1_000_000)
    if t is DataType.interval:
        return str(_interval_micros(value))
    return value
