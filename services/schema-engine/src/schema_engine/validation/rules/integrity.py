"""Integrity rules SF-V090, SF-V091 (mirrors rules/integrity.ts).

They can't arise through editor commands; they protect against hand-edited or third-party files.
SF-V090 gates every other rule on the flagged element (see `validation.engine`).
"""

from schema_engine.model.canonical import Model
from schema_engine.validation.issues import RuleHit, TargetKind
from schema_engine.validation.rules.common import Rule, key_elements


def _v090(model: Model) -> list[RuleHit]:
    hits: list[RuleHit] = []
    # Like the editor's `new Map(...)`: for a duplicated table ID the last table wins.
    columns_of = {t.id: {c.id for c in t.columns} for t in model.schema_.tables}

    for table in model.schema_.tables:
        own = columns_of[table.id]
        hits.extend(
            RuleHit(e.target_kind, e.id, table.id, "References a column that is not in this table")
            for e in key_elements(table)
            if any(column not in own for column in e.columns)
        )

    for fk in model.schema_.foreignKeys:
        child = columns_of.get(fk.childTableId)
        parent = columns_of.get(fk.parentTableId)
        broken = (
            child is None
            or parent is None
            or any(c not in child for c in fk.childColumnIds)
            or any(c not in parent for c in fk.parentColumnIds)
        )
        if broken:
            hits.append(
                RuleHit(
                    "foreignKey",
                    fk.id,
                    fk.childTableId,
                    "Relationship references a missing table or column",
                )
            )
    return hits


def _v091(model: Model) -> list[RuleHit]:
    seen: set[str] = set()
    reported: set[str] = set()
    hits: list[RuleHit] = []

    def visit(kind: TargetKind, element_id: str, table_id: str | None) -> None:
        if element_id not in seen:
            seen.add(element_id)
        elif element_id not in reported:
            reported.add(element_id)
            hits.append(
                RuleHit(
                    kind, element_id, table_id, f"ID {element_id} is used by more than one element"
                )
            )

    for t in model.schema_.tables:
        visit("table", t.id, t.id)
        for c in t.columns:
            visit("column", c.id, t.id)
        for e in key_elements(t):
            visit(e.target_kind, e.id, t.id)
    for fk in model.schema_.foreignKeys:
        visit("foreignKey", fk.id, fk.childTableId)
    return hits


GATING_CODE = "SF-V090"

INTEGRITY_RULES = [
    Rule("SF-V090", "error", _v090),
    Rule("SF-V091", "error", _v091),
]
