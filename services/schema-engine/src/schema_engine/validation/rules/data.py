"""Data checks SF-V100 - SF-V108 (feature 010; specs/010-table-data/contracts/data-checks.md).

Mirrors apps/web/src/domain/validation/rules/data.ts; parity is proven by the shared
`semantic/data-*.json` fixtures. Every hit targets a row (`target_kind="row"`), with the cell's
column in `column_id` for cell checks.

A value that is not set or NULL is never compared, and neither is one that fails SF-V101 - SF-V103
or SF-V108. Foreign keys whose tables or columns don't exist are skipped (SF-V090 reports them).
"""

from collections.abc import Iterator
from dataclasses import dataclass

from schema_engine.model.canonical import Column, ForeignKey, Model, Row, Table
from schema_engine.validation import values
from schema_engine.validation.issues import RuleHit
from schema_engine.validation.rules.common import Rule

Key = tuple[str, ...]


@dataclass(frozen=True, slots=True)
class _TableRows:
    table: Table | None
    table_id: str
    rows: list[Row]


def _tables(model: Model) -> list[_TableRows]:
    if model.data is None:
        return []
    by_id = {t.id: t for t in model.schema_.tables}
    return [
        _TableRows(by_id.get(table_id), table_id, list(data.rows))
        for table_id, data in model.data.tables.items()
    ]


def _valid(column: Column, row: Row) -> str | None:
    """The row's value for `column` if it is set, not NULL and valid; else None."""
    value = row.values.get(column.id)
    if value is None or values.check(column, value) is not None:
        return None
    return value


def _key(columns: list[Column], row: Row) -> Key | None:
    parts: list[str] = []
    for column in columns:
        value = _valid(column, row)
        if value is None:
            return None
        parts.append(values.key(column, value))
    return tuple(parts)


def _columns(table: Table, ids: list[str]) -> list[Column] | None:
    by_id = {c.id: c for c in table.columns}
    found = [by_id.get(i) for i in ids]
    return None if any(c is None for c in found) else [c for c in found if c is not None]


def _hit(table_id: str, row: Row, message: str, column_id: str | None = None) -> RuleHit:
    return RuleHit("row", row.id, table_id, message, column_id)


def _not_null(model: Model) -> list[RuleHit]:
    hits: list[RuleHit] = []
    for data in _tables(model):
        if data.table is None:
            continue
        for row in data.rows:
            for column in data.table.columns:
                if column.nullable:
                    continue
                if column.id in row.values:
                    missing = row.values[column.id] is None
                else:
                    missing = column.default is None and not column.identity
                if missing:
                    hits.append(_hit(data.table_id, row, "Can't be NULL.", column.id))
    return hits


def _value_rule(code: str) -> Rule:
    def check(model: Model) -> list[RuleHit]:
        hits: list[RuleHit] = []
        for data in _tables(model):
            if data.table is None:
                continue
            for row in data.rows:
                for column in data.table.columns:
                    value = row.values.get(column.id)
                    if value is None or values.check(column, value) != code:
                        continue
                    hits.append(_hit(data.table_id, row, _value_message(code, column), column.id))
        return hits

    return Rule(code, "error", check)


def _value_message(code: str, column: Column) -> str:
    if code == values.TOO_LONG:
        return f"Longer than {column.length or 1} characters."
    if code == values.OUT_OF_PRECISION:
        return f"Doesn't fit numeric({column.precision}, {column.scale or 0})."
    return f"Not a valid {column.dataType.value}."


def _key_sets(table: Table) -> Iterator[tuple[str, list[Column], str]]:
    """(code, columns, label) of the table's primary key and unique keys."""
    if table.primaryKey is not None:
        columns = _columns(table, list(table.primaryKey.columnIds))
        if columns:
            yield "SF-V104", columns, "primary key"
    for unique in table.uniqueConstraints:
        columns = _columns(table, list(unique.columnIds))
        if columns:
            yield "SF-V105", columns, "unique key"
    for index in table.indexes:
        if index.unique:
            columns = _columns(table, list(index.columnIds))
            if columns:
                yield "SF-V105", columns, "unique index"


def _duplicates(code: str) -> Rule:
    def check(model: Model) -> list[RuleHit]:
        hits: list[RuleHit] = []
        for data in _tables(model):
            if data.table is None:
                continue
            for key_code, columns, label in _key_sets(data.table):
                if key_code != code:
                    continue
                seen: dict[Key, int] = {}
                for number, row in enumerate(data.rows, start=1):
                    key = _key(columns, row)
                    if key is None:
                        continue
                    if key in seen:
                        hits.append(_hit(data.table_id, row, f"Same {label} as row {seen[key]}."))
                    else:
                        seen[key] = number
        return hits

    return Rule(code, "error", check)


@dataclass(frozen=True, slots=True)
class _Link:
    fk: ForeignKey
    child_columns: list[Column]
    parent_columns: list[Column]
    parent_rows: dict[Key, Row]


def _links(model: Model) -> list[_Link]:
    tables = {t.id: t for t in model.schema_.tables}
    rows = {d.table_id: d.rows for d in _tables(model) if d.table is not None}
    links: list[_Link] = []
    for fk in model.schema_.foreignKeys:
        child, parent = tables.get(fk.childTableId), tables.get(fk.parentTableId)
        if child is None or parent is None:
            continue
        child_columns = _columns(child, list(fk.childColumnIds))
        parent_columns = _columns(parent, list(fk.parentColumnIds))
        if not child_columns or not parent_columns or len(child_columns) != len(parent_columns):
            continue
        parent_rows: dict[Key, Row] = {}
        for row in rows.get(parent.id, []):
            key = _key(parent_columns, row)
            if key is not None:
                parent_rows.setdefault(key, row)
        links.append(_Link(fk, child_columns, parent_columns, parent_rows))
    return links


def _missing_parent(model: Model) -> list[RuleHit]:
    rows = {d.table_id: d.rows for d in _tables(model) if d.table is not None}
    names = {t.id: t.name for t in model.schema_.tables}
    hits: list[RuleHit] = []
    for link in _links(model):
        for row in rows.get(link.fk.childTableId, []):
            key = _key(link.child_columns, row)
            if key is None or key in link.parent_rows:
                continue
            columns = ", ".join(c.name for c in link.parent_columns)
            shown = ", ".join(row.values.get(c.id) or "" for c in link.child_columns)
            message = f"No row in {names[link.fk.parentTableId]} has ({columns}) = ({shown})."
            hits.append(_hit(link.fk.childTableId, row, message))
    return hits


def _dependencies(model: Model) -> dict[str, list[str]]:
    """Row ID → IDs of the other rows it references (feature 010 ordering and SF-V107)."""
    rows = {d.table_id: d.rows for d in _tables(model) if d.table is not None}
    edges: dict[str, list[str]] = {r.id: [] for table_rows in rows.values() for r in table_rows}
    for link in _links(model):
        for row in rows.get(link.fk.childTableId, []):
            key = _key(link.child_columns, row)
            parent = link.parent_rows.get(key) if key is not None else None
            if parent is not None and parent.id != row.id:
                edges[row.id].append(parent.id)
    return edges


def cyclic_rows(model: Model) -> set[str]:
    """IDs of rows on a reference cycle (Tarjan's strongly connected components, iterative)."""
    edges = _dependencies(model)
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    on_stack: set[str] = set()
    stack: list[str] = []
    cyclic: set[str] = set()
    counter = 0
    for start in edges:
        if start in index:
            continue
        work: list[tuple[str, int]] = [(start, 0)]
        while work:
            node, i = work.pop()
            if i == 0:
                index[node] = low[node] = counter
                counter += 1
                stack.append(node)
                on_stack.add(node)
            targets = edges[node]
            if i < len(targets):
                work.append((node, i + 1))
                target = targets[i]
                if target not in index:
                    work.append((target, 0))
                elif target in on_stack:
                    low[node] = min(low[node], index[target])
                continue
            if low[node] == index[node]:
                component: list[str] = []
                while True:
                    member = stack.pop()
                    on_stack.discard(member)
                    component.append(member)
                    if member == node:
                        break
                if len(component) > 1:
                    cyclic.update(component)
            if work:
                parent = work[-1][0]
                low[parent] = min(low[parent], low[node])
    return cyclic


def dependencies(model: Model) -> dict[str, list[str]]:
    """Public view of the row dependency graph, for SQL generation."""
    return _dependencies(model)


def _cycles(model: Model) -> list[RuleHit]:
    cyclic = cyclic_rows(model)
    hits: list[RuleHit] = []
    for data in _tables(model):
        if data.table is None:
            continue
        for row in data.rows:
            if row.id in cyclic:
                hits.append(_hit(data.table_id, row, "Rows reference each other in a cycle."))
    return hits


def _unknown(model: Model) -> list[RuleHit]:
    hits: list[RuleHit] = []
    for data in _tables(model):
        if data.table is None:
            for row in data.rows:
                hits.append(_hit(data.table_id, row, f"No table {data.table_id} in the schema."))
            continue
        known = {c.id for c in data.table.columns}
        for row in data.rows:
            for column_id in row.values:
                if column_id not in known:
                    message = f"No column {column_id} in this table."
                    hits.append(_hit(data.table_id, row, message, column_id))
    return hits


DATA_RULES: list[Rule] = [
    Rule("SF-V100", "error", _not_null),
    _value_rule(values.INVALID),
    _value_rule(values.TOO_LONG),
    _value_rule(values.OUT_OF_PRECISION),
    _duplicates("SF-V104"),
    _duplicates("SF-V105"),
    Rule("SF-V106", "error", _missing_parent),
    Rule("SF-V107", "error", _cycles),
    Rule("SF-V108", "error", _unknown),
]
