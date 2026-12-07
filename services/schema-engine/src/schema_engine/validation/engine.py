"""Runs the shared rule catalogue (FR-030; mirrors apps/web/src/domain/validation/engine.ts).

SF-V090 runs first; any element it flags is skipped by every other rule. Issues are sorted like
the editor sorts them: errors first, then table ID, then code, then target ID, comparing strings
by UTF-16 code units.
"""

from schema_engine.model.canonical import Model
from schema_engine.validation.issues import Issue, RuleHit
from schema_engine.validation.rules.common import Rule
from schema_engine.validation.rules.constraints import CONSTRAINT_RULES
from schema_engine.validation.rules.data import DATA_RULES
from schema_engine.validation.rules.defaults import DEFAULT_RULES
from schema_engine.validation.rules.foreign_keys import FOREIGN_KEY_RULES
from schema_engine.validation.rules.integrity import GATING_CODE, INTEGRITY_RULES
from schema_engine.validation.rules.keys import KEY_RULES
from schema_engine.validation.rules.names import NAME_RULES
from schema_engine.validation.rules.tables import TABLE_RULES
from schema_engine.validation.text import code_unit_key

ALL_RULES: list[Rule] = [
    *NAME_RULES,
    *TABLE_RULES,
    *KEY_RULES,
    *DEFAULT_RULES,
    *CONSTRAINT_RULES,
    *FOREIGN_KEY_RULES,
    *INTEGRITY_RULES,
    *DATA_RULES,
]

_SEVERITY_ORDER = {"error": 0, "warning": 1}


def _sort_key(issue: Issue) -> tuple[int, bytes, bytes, bytes, bytes]:
    return (
        _SEVERITY_ORDER[issue.severity],
        code_unit_key(issue.table_id or ""),
        code_unit_key(issue.code),
        code_unit_key(issue.target_id),
        code_unit_key(issue.column_id or ""),
    )


def validate(model: Model, rules: list[Rule] | None = None) -> list[Issue]:
    """Every issue in the model, deterministically ordered."""
    active = ALL_RULES if rules is None else rules
    issues: list[Issue] = []
    broken: set[str] = set()

    for rule in active:
        if rule.code == GATING_CODE:
            for hit in rule.check(model):
                broken.add(hit.target_id)
                issues.append(_issue(rule, hit))

    for rule in active:
        if rule.code == GATING_CODE:
            continue
        issues.extend(_issue(rule, hit) for hit in rule.check(model) if hit.target_id not in broken)
    return sorted(issues, key=_sort_key)


def _issue(rule: Rule, hit: RuleHit) -> Issue:
    return Issue(
        rule.code,
        rule.severity,
        hit.target_kind,
        hit.target_id,
        hit.table_id,
        hit.message,
        hit.column_id,
    )
