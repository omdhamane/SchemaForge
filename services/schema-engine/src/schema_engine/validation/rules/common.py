"""Building blocks shared by the rule modules."""

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Protocol

from schema_engine.model.canonical import Column, Model, Table
from schema_engine.validation.issues import RuleHit, Severity, TargetKind
from schema_engine.validation.text import code_unit_key, lower


@dataclass(frozen=True, slots=True)
class Rule:
    code: str
    severity: Severity
    check: Callable[[Model], list[RuleHit]]


class _HasIdAndName(Protocol):
    @property
    def id(self) -> str: ...

    @property
    def name(self) -> str: ...


def duplicates_except_lowest[T: _HasIdAndName](items: Iterable[T]) -> list[T]:
    """Every member of each case-insensitive name group except the one with the lowest ID."""
    groups: dict[str, list[T]] = {}
    for item in items:
        groups.setdefault(lower(item.name), []).append(item)
    return [
        item
        for group in groups.values()
        for item in sorted(group, key=lambda member: code_unit_key(member.id))[1:]
    ]


def column_rule(code: str, severity: Severity, test: Callable[[Column, Table], str | None]) -> Rule:
    """A rule that looks at each column on its own."""

    def check(model: Model) -> list[RuleHit]:
        hits: list[RuleHit] = []
        for table in model.schema_.tables:
            for column in table.columns:
                message = test(column, table)
                if message is not None:
                    hits.append(RuleHit("column", column.id, table.id, message))
        return hits

    return Rule(code, severity, check)


@dataclass(frozen=True, slots=True)
class KeyElement:
    """A primary key, unique constraint or index, seen as a column list on a table."""

    target_kind: TargetKind
    id: str
    columns: list[str]
    label: str


def key_elements(table: Table) -> list[KeyElement]:
    elements: list[KeyElement] = []
    if table.primaryKey is not None:
        pk = table.primaryKey
        elements.append(KeyElement("primaryKey", pk.id, pk.columnIds, "Primary key"))
    elements.extend(
        KeyElement("uniqueConstraint", u.id, u.columnIds, "Unique constraint")
        for u in table.uniqueConstraints
    )
    elements.extend(KeyElement("index", i.id, i.columnIds, "Index") for i in table.indexes)
    return elements
