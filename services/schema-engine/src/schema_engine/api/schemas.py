"""Response bodies (Pydantic v2 boundary models, Constitution VI.3).

Field names follow packages/contracts/openapi/schema-engine.v1.yaml exactly (camelCase).
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict

from schema_engine.validation.issues import Issue


class _Frozen(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


class IssueOut(_Frozen):
    code: str
    severity: Literal["error", "warning"]
    targetKind: Literal[  # noqa: N815
        "table", "column", "primaryKey", "uniqueConstraint", "index", "foreignKey", "row"
    ]
    targetId: str  # noqa: N815
    tableId: str | None  # noqa: N815
    #: Feature 010: the cell's column for data issues; left out (None) otherwise.
    columnId: str | None = None  # noqa: N815
    message: str

    @classmethod
    def of(cls, issue: Issue) -> "IssueOut":
        return cls(
            code=issue.code,
            severity=issue.severity,
            targetKind=issue.target_kind,
            targetId=issue.target_id,
            tableId=issue.table_id,
            columnId=issue.column_id,
            message=issue.message,
        )


class Summary(_Frozen):
    errors: int
    warnings: int

    @classmethod
    def of(cls, issues: list[Issue]) -> "Summary":
        errors = sum(1 for i in issues if i.severity == "error")
        return cls(errors=errors, warnings=len(issues) - errors)


class GenerationScript(_Frozen):
    sql: str
    warnings: list[IssueOut]


class ValidationResult(_Frozen):
    issues: list[IssueOut]
    summary: Summary


class ModelInvalidError(_Frozen):
    code: Literal["MODEL_INVALID"] = "MODEL_INVALID"
    message: str
    correlationId: str  # noqa: N815
    issues: list[IssueOut]
    summary: Summary


ReasonCode = Literal[
    "INVALID_UTF8",
    "INVALID_JSON",
    "INVALID_UNICODE",
    "NOT_A_MODEL",
    "UNSUPPORTED_FORMAT_VERSION",
    "SCHEMA_VIOLATION",
]


class DocumentRefusedError(_Frozen):
    code: Literal["DOCUMENT_REFUSED"] = "DOCUMENT_REFUSED"
    message: str
    path: str | None = None
    correlationId: str  # noqa: N815
    reason: ReasonCode
