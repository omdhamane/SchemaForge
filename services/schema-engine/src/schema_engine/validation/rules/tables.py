"""Table rules SF-V010-SF-V012 and type-modifier rules SF-V020-SF-V022.

Mirrors apps/web/src/domain/validation/rules/tables.ts and columns.ts.
"""

from schema_engine.model.canonical import Column, Model, Table
from schema_engine.validation.datatypes import accepts_length, accepts_precision_scale
from schema_engine.validation.issues import RuleHit
from schema_engine.validation.rules.common import Rule, column_rule
from schema_engine.validation.text import code_unit_key, lower


def _v010(model: Model) -> list[RuleHit]:
    hits: list[RuleHit] = []
    for table in model.schema_.tables:
        seen: set[str] = set()
        for column in sorted(table.columns, key=lambda c: code_unit_key(c.id)):
            key = lower(column.name)
            if key in seen:
                hits.append(
                    RuleHit(
                        "column",
                        column.id,
                        table.id,
                        f'Column name "{column.name}" is already used in table "{table.name}"',
                    )
                )
            else:
                seen.add(key)
    return hits


def _v011(model: Model) -> list[RuleHit]:
    return [
        RuleHit("table", t.id, t.id, "Table has no columns")
        for t in model.schema_.tables
        if not t.columns
    ]


def _v012(model: Model) -> list[RuleHit]:
    return [
        RuleHit("table", t.id, t.id, "Table has no primary key")
        for t in model.schema_.tables
        if t.columns and t.primaryKey is None
    ]


def _v020(c: Column, _t: Table) -> str | None:
    if c.length is not None and not accepts_length(c.dataType):
        return f"Type {c.dataType.value} does not take a length"
    return None


def _v021(c: Column, _t: Table) -> str | None:
    if (c.precision is not None or c.scale is not None) and not accepts_precision_scale(c.dataType):
        return f"Type {c.dataType.value} does not take precision or scale"
    return None


def _v022(c: Column, _t: Table) -> str | None:
    if not accepts_precision_scale(c.dataType) or c.scale is None:
        return None
    if c.precision is None:
        return "Scale is set without precision"
    if c.scale > c.precision:
        return f"Scale ({c.scale}) is greater than precision ({c.precision})"
    return None


TABLE_RULES = [
    Rule("SF-V010", "error", _v010),
    Rule("SF-V011", "warning", _v011),
    Rule("SF-V012", "warning", _v012),
    column_rule("SF-V020", "error", _v020),
    column_rule("SF-V021", "error", _v021),
    column_rule("SF-V022", "error", _v022),
]
