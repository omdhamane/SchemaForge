"""Primary key and identity rules SF-V030-SF-V033 (mirrors rules/columns.ts)."""

from schema_engine.model.canonical import Column, Table
from schema_engine.validation.datatypes import is_integer_type
from schema_engine.validation.rules.common import column_rule


def _v030(c: Column, t: Table) -> str | None:
    in_pk = t.primaryKey is not None and c.id in t.primaryKey.columnIds
    return "Primary key column must be NOT NULL" if c.nullable and in_pk else None


def _v031(c: Column, _t: Table) -> str | None:
    if c.identity and not is_integer_type(c.dataType):
        return f"Identity is only allowed on smallint, integer, or bigint (not {c.dataType.value})"
    return None


def _v032(c: Column, _t: Table) -> str | None:
    return "Identity column must be NOT NULL" if c.identity and c.nullable else None


def _v033(c: Column, _t: Table) -> str | None:
    if c.identity and c.default is not None:
        return "Identity column cannot have a default"
    return None


KEY_RULES = [
    column_rule("SF-V030", "error", _v030),
    column_rule("SF-V031", "error", _v031),
    column_rule("SF-V032", "error", _v032),
    column_rule("SF-V033", "error", _v033),
]
