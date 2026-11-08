"""Why a request body is not accepted as a model (data-model.md section 2)."""

from dataclasses import dataclass
from enum import StrEnum


class RefusalReason(StrEnum):
    """Parsing stage that refused the document. The parity contract with the editor."""

    TOO_LARGE = "TOO_LARGE"
    INVALID_UTF8 = "INVALID_UTF8"
    INVALID_JSON = "INVALID_JSON"
    INVALID_UNICODE = "INVALID_UNICODE"
    NOT_A_MODEL = "NOT_A_MODEL"
    UNSUPPORTED_FORMAT_VERSION = "UNSUPPORTED_FORMAT_VERSION"
    SCHEMA_VIOLATION = "SCHEMA_VIOLATION"


@dataclass(frozen=True, slots=True)
class DocumentRefusal:
    """A refused document: the stage, the editor's message for it, and for schema violations the
    JSON Pointer of the reported error."""

    reason: RefusalReason
    message: str
    path: str | None = None
