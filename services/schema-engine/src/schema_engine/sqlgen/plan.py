"""Statement ordering (FR-012 - FR-016; contracts/sql-generation.md section 3; data-model 6).

1. Foreign keys inside a strongly connected component of the table graph (including
   self-references) are cyclic: they are added with ALTER TABLE after every table exists.
2. Tables are created in dependency order over the remaining (inline) foreign keys. Among the
   tables that are ready, the smallest (lowercase name, name, ID) comes first, comparing strings
   by UTF-16 code units, like the editor.
3. Inline foreign keys, unique constraints and indexes follow ascending ID order.
"""

import heapq
from collections import defaultdict
from dataclasses import dataclass

from schema_engine.model.canonical import ForeignKey, Index, Model, Table
from schema_engine.validation.naming import derive_names
from schema_engine.validation.text import code_unit_key, lower


@dataclass(frozen=True)
class Plan:
    tables: list[Table]
    """Tables in creation order."""
    inline_fks: dict[str, list[ForeignKey]]
    """Child table ID → foreign keys created inside its CREATE TABLE, ascending ID."""
    deferred_fks: list[ForeignKey]
    """Cyclic foreign keys, added at the end with ALTER TABLE, ascending ID."""
    indexes: dict[str, list[Index]]
    """Table ID → its indexes, ascending ID."""
    names: dict[str, str]
    """Element ID → final name (explicit, or derived by the naming contract)."""


def _components(table_ids: list[str], edges: dict[str, list[str]]) -> dict[str, int]:
    """Tarjan's strongly connected components, iterative (no recursion limit)."""
    index_of: dict[str, int] = {}
    low: dict[str, int] = {}
    on_stack: set[str] = set()
    stack: list[str] = []
    component: dict[str, int] = {}
    counter = 0
    next_component = 0

    for root in table_ids:
        if root in index_of:
            continue
        work: list[tuple[str, int]] = [(root, 0)]
        while work:
            node, child_pos = work.pop()
            if child_pos == 0:
                index_of[node] = low[node] = counter
                counter += 1
                stack.append(node)
                on_stack.add(node)
            successors = edges.get(node, [])
            if child_pos < len(successors):
                work.append((node, child_pos + 1))
                nxt = successors[child_pos]
                if nxt not in index_of:
                    work.append((nxt, 0))
                elif nxt in on_stack:
                    low[node] = min(low[node], index_of[nxt])
                continue
            # All successors done: propagate to the parent frame and close a component.
            if work:
                parent = work[-1][0]
                low[parent] = min(low[parent], low[node])
            if low[node] == index_of[node]:
                while True:
                    member = stack.pop()
                    on_stack.discard(member)
                    component[member] = next_component
                    if member == node:
                        break
                next_component += 1
    return component


def _table_key(table: Table) -> tuple[bytes, bytes, bytes]:
    return (code_unit_key(lower(table.name)), code_unit_key(table.name), code_unit_key(table.id))


def _by_id(element_id: str) -> bytes:
    return code_unit_key(element_id)


def build_plan(model: Model) -> Plan:
    """Orders a model without validation errors for rendering."""
    tables = model.schema_.tables
    by_id = {t.id: t for t in tables}
    fks = sorted(model.schema_.foreignKeys, key=lambda fk: _by_id(fk.id))

    edges: dict[str, list[str]] = defaultdict(list)
    for fk in fks:
        edges[fk.parentTableId].append(fk.childTableId)
    component = _components(sorted(by_id, key=_by_id), edges)

    inline: dict[str, list[ForeignKey]] = defaultdict(list)
    deferred: list[ForeignKey] = []
    waiting_on: dict[str, int] = dict.fromkeys(by_id, 0)
    children: dict[str, list[str]] = defaultdict(list)
    for fk in fks:
        child, parent = fk.childTableId, fk.parentTableId
        if child == parent or component[child] == component[parent]:
            deferred.append(fk)
        else:
            inline[child].append(fk)
            waiting_on[child] += 1
            children[parent].append(child)

    ready = [(_table_key(t), t.id) for t in tables if waiting_on[t.id] == 0]
    heapq.heapify(ready)
    ordered: list[Table] = []
    while ready:
        _, table_id = heapq.heappop(ready)
        ordered.append(by_id[table_id])
        for child in children[table_id]:
            waiting_on[child] -= 1
            if waiting_on[child] == 0:
                heapq.heappush(ready, (_table_key(by_id[child]), child))

    names = derive_names(model)
    for table in tables:
        if table.primaryKey is not None and table.primaryKey.name is not None:
            names[table.primaryKey.id] = table.primaryKey.name
        for uq in table.uniqueConstraints:
            if uq.name is not None:
                names[uq.id] = uq.name
        for index in table.indexes:
            if index.name is not None:
                names[index.id] = index.name
    for fk in fks:
        if fk.name is not None:
            names[fk.id] = fk.name

    return Plan(
        tables=ordered,
        inline_fks=dict(inline),
        deferred_fks=deferred,
        indexes={t.id: sorted(t.indexes, key=lambda i: _by_id(i.id)) for t in tables},
        names=names,
    )
