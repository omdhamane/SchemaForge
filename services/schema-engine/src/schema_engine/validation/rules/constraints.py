"""Key and index rules SF-V050, SF-V051 (mirrors rules/constraints.ts)."""

from schema_engine.model.canonical import Model
from schema_engine.validation.issues import RuleHit
from schema_engine.validation.rules.common import Rule, key_elements
from schema_engine.validation.text import code_unit_key


def _v050(model: Model) -> list[RuleHit]:
    return [
        RuleHit(e.target_kind, e.id, table.id, f"{e.label} lists a column more than once")
        for table in model.schema_.tables
        for e in key_elements(table)
        if len(set(e.columns)) != len(e.columns)
    ]


def _v051(model: Model) -> list[RuleHit]:
    hits: list[RuleHit] = []
    for table in model.schema_.tables:
        for index in table.indexes:
            if table.primaryKey is not None and index.columnIds == table.primaryKey.columnIds:
                message = "Index duplicates the primary key"
            elif any(index.columnIds == u.columnIds for u in table.uniqueConstraints):
                message = "Index duplicates a unique constraint"
            elif any(
                code_unit_key(other.id) < code_unit_key(index.id)
                and index.columnIds == other.columnIds
                for other in table.indexes
            ):
                message = "Index duplicates another index"
            else:
                continue
            hits.append(RuleHit("index", index.id, table.id, message))
    return hits


CONSTRAINT_RULES = [
    Rule("SF-V050", "error", _v050),
    Rule("SF-V051", "warning", _v051),
]
