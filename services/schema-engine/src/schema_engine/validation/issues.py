"""Issue shape shared with the editor (data-model.md section 3; validation-rules.md)."""

from dataclasses import dataclass
from typing import Literal

Severity = Literal["error", "warning"]
TargetKind = Literal[
    "table", "column", "primaryKey", "uniqueConstraint", "index", "foreignKey", "row"
]


@dataclass(frozen=True, slots=True)
class RuleHit:
    """What a rule reports; the engine adds the rule's code and severity."""

    target_kind: TargetKind
    target_id: str
    table_id: str | None
    message: str
    #: Feature 010: the cell's column for data issues (target kind "row"), else None.
    column_id: str | None = None


@dataclass(frozen=True, slots=True)
class Issue:
    """A validation issue. `code` and `target_id` are the parity contract; `message` is not."""

    code: str
    severity: Severity
    target_kind: TargetKind
    target_id: str
    table_id: str | None
    message: str
    #: Feature 010: the cell's column for data issues, else None.
    column_id: str | None = None
