"""INSERT statements for the model's rows (feature 010; specs/010-table-data/contracts/
sql-inserts.md, ADR-0016).

One statement per row, after the DDL. Every value is a string literal with `'` doubled (the
script sets `standard_conforming_strings = on`), NULL is `NULL`, and columns that aren't set are
left out. A comment names the row by its ID (generated, pattern-checked), never by a name or a
value, and doesn't depend on the order of tables in the model. Rows are ordered so that a row's
parent rows come first: a stable topological sort, ready rows taken by the table's place in the
DDL, then by row number. Validation refuses cycles (SF-V107) before generation.
"""

import heapq

from schema_engine.model.canonical import Model, Row, Table
from schema_engine.sqlgen.plan import Plan
from schema_engine.sqlgen.quote import quote_ident
from schema_engine.validation.rules.data import dependencies


def literal(value: str | None) -> str:
    """`NULL`, or the value as an SQL string literal."""
    if value is None:
        return "NULL"
    return "'" + value.replace("'", "''") + "'"


def _insert(table: Table, row: Row) -> str:
    columns = [c for c in table.columns if c.id in row.values]
    if not columns:
        return f"INSERT INTO {quote_ident(table.name)} DEFAULT VALUES;\n"
    names = ", ".join(quote_ident(c.name) for c in columns)
    values = ", ".join(literal(row.values[c.id]) for c in columns)
    # Identifiers go through quote_ident and values through literal: S608 is a false positive.
    return f"INSERT INTO {quote_ident(table.name)} ({names}) VALUES ({values});\n"  # noqa: S608


def insert_statements(model: Model, plan: Plan) -> list[str]:
    """The INSERT statements, each with its `-- Row <row ID>` comment, in order."""
    if model.data is None:
        return []
    rank = {t.id: n for n, t in enumerate(plan.tables)}
    tables = {t.id: t for t in model.schema_.tables}
    place: dict[str, tuple[int, int, Table, Row]] = {}
    for table_id, data in model.data.tables.items():
        table = tables.get(table_id)
        if table is None:
            continue
        for number, row in enumerate(data.rows, start=1):
            place[row.id] = (rank[table_id], number, table, row)

    parents = {row_id: set(ids) & place.keys() for row_id, ids in dependencies(model).items()}
    children: dict[str, list[str]] = {}
    for row_id, ids in parents.items():
        for parent in ids:
            children.setdefault(parent, []).append(row_id)
    waiting = {row_id: len(parents.get(row_id, ())) for row_id in place}
    ready = [(place[r][0], place[r][1], r) for r, count in waiting.items() if count == 0]
    heapq.heapify(ready)

    statements: list[str] = []
    while ready:
        _, number, row_id = heapq.heappop(ready)
        _, _, table, row = place[row_id]
        statements.append(f"-- Row {row_id}\n{_insert(table, row)}")
        for child in children.get(row_id, []):
            waiting[child] -= 1
            if waiting[child] == 0:
                heapq.heappush(ready, (place[child][0], place[child][1], child))
    if len(statements) != len(place):
        # Only reachable with a cycle, which SF-V107 refuses before generation.
        raise ValueError("rows reference each other in a cycle")
    return statements
