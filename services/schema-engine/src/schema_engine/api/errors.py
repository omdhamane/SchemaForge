"""Error envelope `{ code, message, path?, correlationId }` (Constitution III.6, FR-041).

Pydantic v2 boundary models (Constitution VI.3) matching
packages/contracts/openapi/schema-engine.v1.yaml.
"""

from enum import StrEnum

from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict

from schema_engine.api.correlation import current_correlation_id


class ErrorCode(StrEnum):
    DOCUMENT_TOO_LARGE = "DOCUMENT_TOO_LARGE"
    UNSUPPORTED_MEDIA_TYPE = "UNSUPPORTED_MEDIA_TYPE"
    RATE_LIMITED = "RATE_LIMITED"
    ENGINE_UNAVAILABLE = "ENGINE_UNAVAILABLE"
    ENGINE_TIMEOUT = "ENGINE_TIMEOUT"
    INTERNAL_ERROR = "INTERNAL_ERROR"
    NOT_FOUND = "NOT_FOUND"
    METHOD_NOT_ALLOWED = "METHOD_NOT_ALLOWED"
    UNAUTHENTICATED = "UNAUTHENTICATED"
    # Feature 007 (SQL import).
    REQUEST_TOO_LARGE = "REQUEST_TOO_LARGE"
    SQL_REFUSED = "SQL_REFUSED"
    IMPORT_TIMEOUT = "IMPORT_TIMEOUT"
    # Feature 018 (SQL Worksheet query gate).
    QUERY_TOO_LARGE = "QUERY_TOO_LARGE"
    REQUEST_INVALID = "REQUEST_INVALID"


class ErrorEnvelope(BaseModel):
    model_config = ConfigDict(frozen=True, populate_by_name=True)

    code: ErrorCode
    message: str
    path: str | None = None
    correlationId: str  # noqa: N815 - the contract's field name


MESSAGES: dict[ErrorCode, str] = {
    ErrorCode.NOT_FOUND: "Not found.",
    ErrorCode.METHOD_NOT_ALLOWED: "Method not allowed.",
    ErrorCode.INTERNAL_ERROR: "Something went wrong. Try again later.",
    ErrorCode.UNAUTHENTICATED: "A valid service credential is required.",
}


def error_response(
    status: int, code: ErrorCode, message: str | None = None, path: str | None = None
) -> JSONResponse:
    envelope = ErrorEnvelope(
        code=code,
        message=message if message is not None else MESSAGES.get(code, code.value),
        path=path,
        correlationId=current_correlation_id(),
    )
    return JSONResponse(status_code=status, content=envelope.model_dump(exclude_none=True))
