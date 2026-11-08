"""Default rules SF-V040 and SF-V041 (mirrors rules/columns.ts)."""

from schema_engine.model.canonical import Column, Table
from schema_engine.validation.defaults import classify_default
from schema_engine.validation.rules.common import column_rule


def _v040(c: Column, _t: Table) -> str | None:
    if (
        c.default is not None
        and classify_default(c.default, c.dataType, c.nullable) == "notAllowed"
    ):
        return f'Default "{c.default}" is not an allowed literal or expression'
    return None


def _v041(c: Column, _t: Table) -> str | None:
    if (
        c.default is not None
        and classify_default(c.default, c.dataType, c.nullable) == "typeMismatch"
    ):
        suffix = "" if c.nullable else " (NOT NULL)"
        return f'Default "{c.default}" does not match type {c.dataType.value}{suffix}'
    return None


DEFAULT_RULES = [
    column_rule("SF-V040", "error", _v040),
    column_rule("SF-V041", "error", _v041),
]
