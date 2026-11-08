"""Name rules SF-V001-SF-V006 (mirrors apps/web/src/domain/validation/rules/names.ts).

Case-insensitive comparison is Unicode default lowercase, no locale, no trimming (naming.md).
"""

from dataclasses import dataclass

from schema_engine.model.canonical import Model
from schema_engine.validation.issues import RuleHit, TargetKind
from schema_engine.validation.naming import (
    MAX_IDENTIFIER_BYTES,
    PLAIN_IDENTIFIER,
    reserved_keywords,
)
from schema_engine.validation.rules.common import Rule, duplicates_except_lowest
from schema_engine.validation.text import ascii_trim, lower, utf8_len

_NUL = chr(0)


@dataclass(frozen=True, slots=True)
class _Named:
    target_kind: TargetKind
    id: str
    table_id: str
    name: str | None  # None: an unnamed constraint (derived name, not checked)
    label: str


@dataclass(frozen=True, slots=True)
class _Explicit:
    id: str
    name: str


def _named_elements(model: Model) -> list[_Named]:
    out: list[_Named] = []
    for t in model.schema_.tables:
        out.append(_Named("table", t.id, t.id, t.name, "Table"))
        out.extend(_Named("column", c.id, t.id, c.name, "Column") for c in t.columns)
        if t.primaryKey is not None:
            out.append(
                _Named("primaryKey", t.primaryKey.id, t.id, t.primaryKey.name, "Primary key")
            )
        out.extend(
            _Named("uniqueConstraint", u.id, t.id, u.name, "Unique constraint")
            for u in t.uniqueConstraints
        )
        out.extend(_Named("index", i.id, t.id, i.name, "Index") for i in t.indexes)
    out.extend(
        _Named("foreignKey", fk.id, fk.childTableId, fk.name, "Foreign key")
        for fk in model.schema_.foreignKeys
    )
    return out


def _blank(name: str) -> bool:
    return ascii_trim(name) == ""


def _too_long(name: str) -> bool:
    return utf8_len(name) > MAX_IDENTIFIER_BYTES


def _has_nul(name: str) -> bool:
    return _NUL in name


def _hit(e: _Named, message: str) -> RuleHit:
    return RuleHit(e.target_kind, e.id, e.table_id, message)


def _v001(model: Model) -> list[RuleHit]:
    return [
        RuleHit("table", t.id, t.id, f'Table name "{t.name}" is already used by another table')
        for t in duplicates_except_lowest(model.schema_.tables)
    ]


def _v002(model: Model) -> list[RuleHit]:
    return [
        _hit(e, f"{e.label} name is empty")
        for e in _named_elements(model)
        if e.name is not None and _blank(e.name)
    ]


def _v003(model: Model) -> list[RuleHit]:
    return [
        _hit(e, f"{e.label} name is longer than {MAX_IDENTIFIER_BYTES} bytes")
        for e in _named_elements(model)
        if e.name is not None and not _blank(e.name) and _too_long(e.name)
    ]


def _v004(model: Model) -> list[RuleHit]:
    hits: list[RuleHit] = []
    for e in _named_elements(model):
        name = e.name
        if name is None or _blank(name) or _too_long(name) or _has_nul(name):
            continue
        if lower(name) in reserved_keywords():
            hits.append(_hit(e, f'{e.label} name "{name}" is a reserved word and must be quoted'))
        elif PLAIN_IDENTIFIER.fullmatch(name) is None:
            hits.append(
                _hit(e, f'{e.label} name "{name}" needs quoting (use lowercase letters, digits, _)')
            )
    return hits


def _v005(model: Model) -> list[RuleHit]:
    explicit = [
        e
        for e in _named_elements(model)
        if e.target_kind not in ("table", "column") and e.name is not None and not _blank(e.name)
    ]
    by_id = {e.id: e for e in explicit}
    duplicates = duplicates_except_lowest(_Explicit(e.id, e.name or "") for e in explicit)
    return [
        _hit(by_id[d.id], f'Name "{d.name}" is already used by another constraint or index')
        for d in duplicates
    ]


def _v006(model: Model) -> list[RuleHit]:
    return [
        _hit(e, f"{e.label} name contains a NUL character, which PostgreSQL does not accept")
        for e in _named_elements(model)
        if e.name is not None and _has_nul(e.name)
    ]


NAME_RULES = [
    Rule("SF-V001", "error", _v001),
    Rule("SF-V002", "error", _v002),
    Rule("SF-V003", "error", _v003),
    Rule("SF-V004", "warning", _v004),
    Rule("SF-V005", "error", _v005),
    Rule("SF-V006", "error", _v006),
]
