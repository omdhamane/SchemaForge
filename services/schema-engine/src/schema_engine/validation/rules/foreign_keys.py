"""Foreign-key rules SF-V060-SF-V064 (mirrors rules/foreignKeys.ts).

Foreign keys with dangling references are flagged by SF-V090 and skipped here. Lookups take the
first element with a matching ID, like the editor's `Array.find`.
"""

from collections.abc import Callable
from dataclasses import dataclass

from schema_engine.model.canonical import Column, ForeignKey, Model, ReferentialAction, Table
from schema_engine.validation.datatypes import base_type_of
from schema_engine.validation.issues import RuleHit
from schema_engine.validation.rules.common import Rule


@dataclass(frozen=True, slots=True)
class _Resolved:
    fk: ForeignKey
    child: Table
    parent: Table
    child_columns: list[Column]
    parent_columns: list[Column]


def _first_table(model: Model, table_id: str) -> Table | None:
    return next((t for t in model.schema_.tables if t.id == table_id), None)


def _first_column(table: Table, column_id: str) -> Column | None:
    return next((c for c in table.columns if c.id == column_id), None)


def _resolved(model: Model) -> list[_Resolved]:
    out: list[_Resolved] = []
    for fk in model.schema_.foreignKeys:
        child = _first_table(model, fk.childTableId)
        parent = _first_table(model, fk.parentTableId)
        if child is None or parent is None:
            continue
        child_columns = [_first_column(child, i) for i in fk.childColumnIds]
        parent_columns = [_first_column(parent, i) for i in fk.parentColumnIds]
        if any(c is None for c in child_columns) or any(c is None for c in parent_columns):
            continue
        out.append(
            _Resolved(
                fk,
                child,
                parent,
                [c for c in child_columns if c is not None],
                [c for c in parent_columns if c is not None],
            )
        )
    return out


def unique_key_column_sets(table: Table) -> list[list[str]]:
    """Column lists of the table's PK, unique constraints and unique indexes (keys.ts)."""
    keys: list[list[str]] = []
    if table.primaryKey is not None:
        keys.append(table.primaryKey.columnIds)
    keys.extend(u.columnIds for u in table.uniqueConstraints)
    keys.extend(i.columnIds for i in table.indexes if i.unique)
    return keys


def same_column_set(a: list[str], b: list[str]) -> bool:
    """Same columns, ignoring order (keys.ts `sameColumnSet`)."""
    if len(a) != len(b):
        return False
    members = set(a)
    return len(members) == len(a) and all(column in members for column in b)


def _has_action(fk: ForeignKey, action: ReferentialAction) -> bool:
    return action in (fk.onDelete, fk.onUpdate)


def _fk_rule(code: str, test: Callable[[_Resolved], str | None]) -> Rule:
    def check(model: Model) -> list[RuleHit]:
        hits: list[RuleHit] = []
        for r in _resolved(model):
            message = test(r)
            if message is not None:
                hits.append(RuleHit("foreignKey", r.fk.id, r.fk.childTableId, message))
        return hits

    return Rule(code, "error", check)


def _v060(r: _Resolved) -> str | None:
    child, parent = len(r.fk.childColumnIds), len(r.fk.parentColumnIds)
    if child != parent:
        return f"Relationship has {child} child and {parent} parent columns"
    return None


def _v061(r: _Resolved) -> str | None:
    if any(same_column_set(key, r.fk.parentColumnIds) for key in unique_key_column_sets(r.parent)):
        return None
    return (
        f"Referenced columns of {r.parent.name or '(unnamed)'} are not its primary key, "
        "a unique constraint, or a unique index"
    )


def _v062(r: _Resolved) -> str | None:
    for c, p in zip(r.child_columns, r.parent_columns, strict=False):
        if base_type_of(c.dataType) != base_type_of(p.dataType):
            return (
                f"{c.name} ({c.dataType.value}) and {p.name} ({p.dataType.value}) "
                "have incompatible types"
            )
    return None


def _v063(r: _Resolved) -> str | None:
    if _has_action(r.fk, ReferentialAction.SET_NULL) and any(
        not c.nullable for c in r.child_columns
    ):
        return "SET NULL needs every child column to be nullable"
    return None


def _v064(r: _Resolved) -> str | None:
    if _has_action(r.fk, ReferentialAction.SET_DEFAULT) and any(
        c.default is None for c in r.child_columns
    ):
        return "SET DEFAULT needs a default value on every child column"
    return None


FOREIGN_KEY_RULES = [
    _fk_rule("SF-V060", _v060),
    _fk_rule("SF-V061", _v061),
    _fk_rule("SF-V062", _v062),
    _fk_rule("SF-V063", _v063),
    _fk_rule("SF-V064", _v064),
]
