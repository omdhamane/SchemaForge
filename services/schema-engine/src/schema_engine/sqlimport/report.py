"""Import report items and their codes (FR-030 - FR-036; contracts/supported-subset.md §4).

Every statement or clause that isn't imported, or is imported differently from how it was written,
becomes one item. Codes are stable; severity is fixed per code.
"""

from dataclasses import dataclass
from enum import StrEnum
from typing import Literal

Severity = Literal["skipped", "changed", "error"]

MAX_TEXT = 300


class Code(StrEnum):
    STATEMENT_SKIPPED = "SF-I001"
    CLAUSE_SKIPPED = "SF-I002"
    TYPE_AS_TEXT = "SF-I003"
    SERIAL_AS_IDENTITY = "SF-I004"
    DEFAULT_DROPPED = "SF-I005"
    SYNTAX_ERROR = "SF-I006"
    DUPLICATE_TABLE = "SF-I007"
    MISSING_REFERENCE = "SF-I008"
    DUPLICATE_NAME = "SF-I009"
    OTHER_SCHEMA = "SF-I010"
    SECOND_PRIMARY_KEY = "SF-I011"
    ALWAYS_AS_BY_DEFAULT = "SF-I012"
    MODIFIER_DROPPED = "SF-I013"
    IDENTITY_OPTIONS_DROPPED = "SF-I014"
    OTHER_DIALECT = "SF-I015"
    # Feature 014: INSERT rows beyond 1,000 for a table.
    ROW_LIMIT = "SF-I016"


SEVERITY: dict[Code, Severity] = {
    Code.STATEMENT_SKIPPED: "skipped",
    Code.CLAUSE_SKIPPED: "skipped",
    Code.TYPE_AS_TEXT: "changed",
    Code.SERIAL_AS_IDENTITY: "changed",
    Code.DEFAULT_DROPPED: "changed",
    Code.SYNTAX_ERROR: "error",
    Code.DUPLICATE_TABLE: "skipped",
    Code.MISSING_REFERENCE: "error",
    Code.DUPLICATE_NAME: "error",
    Code.OTHER_SCHEMA: "skipped",
    Code.SECOND_PRIMARY_KEY: "error",
    Code.ALWAYS_AS_BY_DEFAULT: "changed",
    Code.MODIFIER_DROPPED: "changed",
    Code.IDENTITY_OPTIONS_DROPPED: "changed",
    Code.OTHER_DIALECT: "error",
    Code.ROW_LIMIT: "skipped",
}


def clip(text: str, limit: int = MAX_TEXT) -> str:
    """At most `limit` characters; longer text ends with "…"."""
    return text if len(text) <= limit else text[: limit - 1] + "…"


def sql_excerpt(text: str, limit: int = 80) -> str:
    """Original SQL for a message: whitespace collapsed, cut to `limit` characters."""
    return clip(" ".join(text.split()), limit)


@dataclass(frozen=True, slots=True)
class ReportItem:
    code: Code
    line: int
    message: str
    column: int | None = None
    element: str | None = None

    @property
    def severity(self) -> Severity:
        return SEVERITY[self.code]

    def as_json(self) -> dict[str, object]:
        out: dict[str, object] = {
            "code": self.code.value,
            "severity": self.severity,
            "line": self.line,
            "message": clip(self.message),
        }
        if self.column is not None:
            out["column"] = self.column
        if self.element is not None:
            out["element"] = clip(self.element)
        return out


class Report:
    """Collects items; `items()` returns them ordered by line, then column (FR-036)."""

    def __init__(self) -> None:
        self._items: list[ReportItem] = []

    def add(
        self,
        code: Code,
        line: int,
        message: str,
        *,
        column: int | None = None,
        element: str | None = None,
    ) -> None:
        self._items.append(ReportItem(code, line, message, column, element))

    def mark(self) -> int:
        return len(self._items)

    def rollback(self, mark: int) -> None:
        del self._items[mark:]

    def items(self) -> list[ReportItem]:
        return sorted(self._items, key=lambda i: (i.line, i.column or 0))
