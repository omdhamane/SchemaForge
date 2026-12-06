"""Derived default names and the quoting rule (FR-016, FR-017, FR-032).

Normative algorithm: `specs/001-visual-schema-editor/contracts/naming.md`. Mirrors the editor's
`apps/web/src/domain/naming.ts`; both must give identical names for every case in
`packages/contracts/fixtures/naming/`.
"""

import json
import re
from dataclasses import dataclass
from functools import cache
from typing import Literal

from schema_engine.contracts import reserved_keywords_path
from schema_engine.model.canonical import Model
from schema_engine.validation.text import code_unit_key, lower, utf8_len

MAX_IDENTIFIER_BYTES = 63

# `fullmatch`, not `match` + `$`: Python's `$` also matches before a final newline, JavaScript's
# (the editor's /^[a-z_][a-z0-9_$]*$/) does not.
PLAIN_IDENTIFIER = re.compile(r"[a-z_][a-z0-9_$]*")
# SF-V004 does not warn about case alone: a mixed-case name such as "Customer" is quoted in the
# SQL (`needs_quoting` still uses the lowercase pattern) and keeps its case. Only special
# characters, a leading digit, or a reserved word warn. Mirrors the editor's
# /^[A-Za-z_][A-Za-z0-9_$]*$/.
PLAIN_IDENTIFIER_ANY_CASE = re.compile(r"[A-Za-z_][A-Za-z0-9_$]*")

Label = Literal["pkey", "key", "idx", "fkey"]


@cache
def reserved_keywords() -> frozenset[str]:
    """The pinned PostgreSQL 17 reserved keywords (lowercase)."""
    words: list[str] = json.loads(reserved_keywords_path().read_text(encoding="utf-8"))
    return frozenset(words)


def needs_quoting(name: str) -> bool:
    """True when `name` must be double-quoted in SQL (FR-017).

    The plain-identifier pattern only admits lowercase, so checking `name` or `lower(name)`
    against the keyword list gives the same answer for every name that passes the pattern.
    """
    return PLAIN_IDENTIFIER.fullmatch(name) is None or lower(name) in reserved_keywords()


def _fit(prefix: str, suffix: str) -> str:
    """Shortens `prefix` by whole code points until `prefix + suffix` fits in 63 bytes (step 3)."""
    budget = MAX_IDENTIFIER_BYTES - utf8_len(suffix)
    points = list(prefix)  # a Python str iterates by code point, like [...prefix] in JavaScript
    size = utf8_len(prefix)
    while size > budget and points:
        size -= utf8_len(points.pop())
    return "".join(points) + suffix


@dataclass(frozen=True, slots=True)
class _Unnamed:
    id: str
    parts: tuple[str, ...]
    label: Label


def derive_names(model: Model) -> dict[str, str]:
    """Element ID → derived name, for every PK, UQ, index and FK whose `name` is null.

    Explicitly named elements are not included. A column ID that doesn't resolve (SF-V090) is
    used as its own name, as the editor does.
    """
    tables = model.schema_.tables
    table_name = {t.id: t.name for t in tables}
    column_name = {c.id: c.name for t in tables for c in t.columns}

    def columns(ids: list[str]) -> tuple[str, ...]:
        return tuple(column_name.get(i, i) for i in ids)

    used: set[str] = set()  # step 4: lowercase explicit names
    unnamed: list[_Unnamed] = []

    def consider(element_id: str, name: str | None, parts: tuple[str, ...], label: Label) -> None:
        if name is None:
            unnamed.append(_Unnamed(element_id, parts, label))
        else:
            used.add(lower(name))

    for table in tables:
        if table.primaryKey is not None:
            pk = table.primaryKey
            consider(pk.id, pk.name, (table.name,), "pkey")
        for uq in table.uniqueConstraints:
            consider(uq.id, uq.name, (table.name, *columns(uq.columnIds)), "key")
        for idx in table.indexes:
            consider(idx.id, idx.name, (table.name, *columns(idx.columnIds)), "idx")
    for fk in model.schema_.foreignKeys:
        child = table_name.get(fk.childTableId, fk.childTableId)
        consider(fk.id, fk.name, (child, *columns(fk.childColumnIds)), "fkey")

    # Step 5: ascending full-ID order by UTF-16 code units (fk_ < idx_ < pk_ < uq_).
    unnamed.sort(key=lambda element: code_unit_key(element.id))

    result: dict[str, str] = {}
    for element in unnamed:
        prefix = "_".join(element.parts)  # step 2
        chosen = _fit(prefix, f"_{element.label}")  # step 3
        n = 1
        while lower(chosen) in used:  # step 6
            chosen = _fit(prefix, f"_{element.label}{n}")
            n += 1
        used.add(lower(chosen))  # step 7
        result[element.id] = chosen
    return result
