"""`/api/v1` endpoints (FR-040, FR-041). Every route requires the gateway's service identity.

The body is read as raw bytes, at most 10 MB, and parsed with the editor's rules, so the engine
sees exactly what the editor would open. Validation and generation are CPU-bound and run in a
worker thread to keep the event loop responsive (health checks stay fast).
"""

from typing import cast

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from schema_engine.api.auth import require_service_identity
from schema_engine.api.correlation import current_correlation_id
from schema_engine.api.errors import ErrorCode, error_response
from schema_engine.api.schemas import (
    DocumentRefusedError,
    GenerationScript,
    IssueOut,
    ModelInvalidError,
    ReasonCode,
    Summary,
    ValidationResult,
)
from schema_engine.document.parse import MAX_DOCUMENT_BYTES, parse_document
from schema_engine.document.parse import DocumentRefusedError as Refused
from schema_engine.document.refusal import RefusalReason
from schema_engine.sqlgen.plan import build_plan
from schema_engine.sqlgen.render import render
from schema_engine.validation.engine import validate
from schema_engine.validation.issues import Issue

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_service_identity)])


class _TooLargeError(Exception):
    pass


async def _read_body(request: Request) -> bytes:
    """The body, refused as soon as it passes 10 MB (before the rest is read)."""
    declared = request.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared) > MAX_DOCUMENT_BYTES:
        raise _TooLargeError
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_DOCUMENT_BYTES:
            raise _TooLargeError
        chunks.append(chunk)
    return b"".join(chunks)


def _json(status: int, model: BaseModel) -> JSONResponse:
    return JSONResponse(status_code=status, content=model.model_dump(exclude_none=True))


def _refusal_response(error: Refused) -> Response:
    refusal = error.refusal
    if refusal.reason == RefusalReason.TOO_LARGE:
        return error_response(413, ErrorCode.DOCUMENT_TOO_LARGE, refusal.message)
    return _json(
        422,
        DocumentRefusedError(
            message=refusal.message,
            path=refusal.path,
            correlationId=current_correlation_id(),
            reason=cast(ReasonCode, refusal.reason.value),
        ),
    )


def _generate(body: bytes) -> tuple[str | None, list[Issue]]:
    """Validates once; renders only when there are no errors (FR-021)."""
    model = parse_document(body)
    issues = validate(model)
    if any(issue.severity == "error" for issue in issues):
        return None, issues
    return render(model, build_plan(model)), issues


def _validate(body: bytes) -> list[Issue]:
    return validate(parse_document(body))


@router.post("/validate")
async def validate_model(request: Request) -> Response:
    """Validates a model document and returns every issue (200 even when there are errors)."""
    try:
        body = await _read_body(request)
        issues = await run_in_threadpool(_validate, body)
    except _TooLargeError:
        return error_response(413, ErrorCode.DOCUMENT_TOO_LARGE, "The file is larger than 10 MB.")
    except Refused as refused:
        return _refusal_response(refused)
    return _json(
        200,
        ValidationResult(issues=[IssueOut.of(i) for i in issues], summary=Summary.of(issues)),
    )


@router.post("/generate-sql")
async def generate_sql(request: Request) -> Response:
    """Generates PostgreSQL 17 DDL, or refuses with every issue when the model has errors."""
    try:
        body = await _read_body(request)
        sql, issues = await run_in_threadpool(_generate, body)
    except _TooLargeError:
        return error_response(413, ErrorCode.DOCUMENT_TOO_LARGE, "The file is larger than 10 MB.")
    except Refused as refused:
        return _refusal_response(refused)
    if sql is None:
        summary = Summary.of(issues)
        noun = "error" if summary.errors == 1 else "errors"
        return _json(
            422,
            ModelInvalidError(
                message=f"SQL can't be generated: the model has {summary.errors} {noun}.",
                correlationId=current_correlation_id(),
                issues=[IssueOut.of(i) for i in issues],
                summary=summary,
            ),
        )
    warnings = [IssueOut.of(i) for i in issues if i.severity == "warning"]
    return _json(200, GenerationScript(sql=sql, warnings=warnings))
