"""Default-value classifier (SF-V040, SF-V041; validation-rules.md "Default grammar").

Mirrors apps/web/src/domain/defaults.ts. Defaults are only classified, never evaluated
(Constitution IV.3). Patterns use `fullmatch`: in Python `$` also matches before a final
newline, which JavaScript's `$` does not.
"""

import re
from enum import StrEnum
from typing import Literal

from schema_engine.model.canonical import DataType
from schema_engine.validation.datatypes import is_date_time_type
from schema_engine.validation.text import ascii_trim, lower

Classification = Literal["ok", "notAllowed", "typeMismatch"]


class DefaultForm(StrEnum):
    INTEGER = "integer"
    DECIMAL = "decimal"
    STRING = "string"
    BOOLEAN = "boolean"
    NULL = "null"
    NOW = "now"
    UUID = "uuid"


_INTEGER = re.compile(r"-?[0-9]+")
_DECIMAL = re.compile(r"-?[0-9]+\.[0-9]+|-?[0-9]+(?:\.[0-9]+)?[eE][+-]?[0-9]+")
# A single-quoted string; a quote inside is written as two quotes ('it''s').
_STRING = re.compile(r"'(?:[^']|'')*'")
# PostgreSQL rejects U+0000 anywhere in SQL text (feature 003, research R14).
_NUL = chr(0)

_NUMERIC_TYPES = frozenset(
    {
        DataType.smallint,
        DataType.integer,
        DataType.bigint,
        DataType.numeric,
        DataType.decimal,
        DataType.real,
        DataType.double_precision,
    }
)
_DECIMAL_TYPES = frozenset(
    {DataType.numeric, DataType.decimal, DataType.real, DataType.double_precision}
)
_STRING_TYPES = frozenset(
    {
        DataType.char,
        DataType.varchar,
        DataType.text,
        DataType.date,
        DataType.time,
        DataType.timestamp,
        DataType.timestamptz,
        DataType.interval,
        DataType.uuid,
        DataType.json,
        DataType.jsonb,
        DataType.bytea,
    }
)


def default_form(text: str) -> DefaultForm | None:
    """The grammar form of a default, or None when it isn't allowed at all."""
    if _NUL in text:
        return None
    value = ascii_trim(text)
    folded = lower(value)
    if _INTEGER.fullmatch(value):
        return DefaultForm.INTEGER
    if _DECIMAL.fullmatch(value):
        return DefaultForm.DECIMAL
    if _STRING.fullmatch(value):
        return DefaultForm.STRING
    if folded in ("true", "false"):
        return DefaultForm.BOOLEAN
    if folded == "null":
        return DefaultForm.NULL
    if folded in ("now()", "current_timestamp"):
        return DefaultForm.NOW
    if folded == "gen_random_uuid()":
        return DefaultForm.UUID
    return None


def _compatible(form: DefaultForm, data_type: DataType, nullable: bool) -> bool:
    match form:
        case DefaultForm.INTEGER:
            return data_type in _NUMERIC_TYPES
        case DefaultForm.DECIMAL:
            return data_type in _DECIMAL_TYPES
        case DefaultForm.STRING:
            return data_type in _STRING_TYPES
        case DefaultForm.BOOLEAN:
            return data_type == DataType.boolean
        case DefaultForm.NULL:
            return nullable
        case DefaultForm.NOW:
            return is_date_time_type(data_type)
        case DefaultForm.UUID:
            return data_type == DataType.uuid


def classify_default(text: str, data_type: DataType, nullable: bool) -> Classification:
    """`notAllowed` (SF-V040), `typeMismatch` (SF-V041) or `ok`. Never evaluates `text`."""
    form = default_form(text)
    if form is None:
        return "notAllowed"
    return "ok" if _compatible(form, data_type, nullable) else "typeMismatch"
