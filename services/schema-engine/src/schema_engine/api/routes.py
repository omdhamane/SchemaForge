"""`/api/v1` endpoints (FR-040, FR-041). Every route requires the gateway's service identity.

The body is read as raw bytes, at most 10 MB, and parsed with the editor's rules, so the engine
sees exactly what the editor would open. Validation and generation are CPU-bound and run in a
worker thread to keep the event loop responsive (health checks stay fast).
"""

import hashlib
import logging
import time
from typing import Any, cast

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ValidationError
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
    SqlAnalysis,
    SqlAnalysisRequest,
    SqlIssueOut,
    SqlPosition,
    Summary,
    ValidationResult,
)
from schema_engine.document.parse import MAX_DOCUMENT_BYTES, parse_document
from schema_engine.document.parse import DocumentRefusedError as Refused
from schema_engine.document.refusal import RefusalReason
from schema_engine.sqlgen.plan import build_plan
from schema_engine.sqlgen.render import render
from schema_engine.sqlimport import DIALECTS, ImportResult, import_sql
from schema_engine.sqlimport.limits import MAX_BYTES as MAX_SQL_BYTES
from schema_engine.sqlimport.limits import ImportRefusedError, ImportTimeoutError
from schema_engine.sqlparse.pg_query import LibraryUnavailableError
from schema_engine.sqlworksheet.analyze import Analysis, analyze_select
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


# ---- Feature 007: SQL import ------------------------------------------------------------------

_import_log = logging.getLogger("schema_engine.import")


async def _read_limited(request: Request, limit: int) -> bytes:
    declared = request.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared) > limit:
        raise _TooLargeError
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise _TooLargeError
        chunks.append(chunk)
    return b"".join(chunks)


def _log_import(outcome: str, size: int, started: float, result: ImportResult | None) -> None:
    """Counts, size, duration and outcome only: never the script or names from it (FR-056)."""
    details: dict[str, object] = {"outcome": outcome, "bytes": size}
    if result is not None:
        details.update(result.summary)
        details["dialect"] = result.dialect
    _import_log.info(
        "sql import",
        extra={
            "durationMs": round((time.monotonic() - started) * 1000, 1),
            "sqlImport": details,
        },
    )


@router.post("/import-sql")
async def import_sql_route(request: Request) -> Response:
    """Reads a PostgreSQL or SQL Server script and returns the model it defines, with a report.

    Feature 007 (FR-054); feature 012: `?dialect=auto|postgresql|sqlserver` (default auto), and the
    rules the script was read with in the response's `dialect`.
    """
    started = time.monotonic()
    dialect = request.query_params.get("dialect", "auto")
    if dialect not in DIALECTS:
        return error_response(
            422, ErrorCode.SQL_REFUSED, "The dialect must be auto, postgresql or sqlserver."
        )
    media_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if media_type != "text/plain":
        return error_response(
            415, ErrorCode.UNSUPPORTED_MEDIA_TYPE, "Send the script as text/plain; charset=utf-8."
        )
    try:
        body = await _read_limited(request, MAX_SQL_BYTES)
    except _TooLargeError:
        _log_import("too_large", MAX_SQL_BYTES + 1, started, None)
        return error_response(413, ErrorCode.REQUEST_TOO_LARGE, "The script is larger than 1 MB.")
    try:
        result = await run_in_threadpool(import_sql, body, dialect=dialect)
    except ImportRefusedError as refused:
        _log_import(refused.reason.lower(), len(body), started, None)
        if refused.reason == "TOO_LARGE":
            return error_response(413, ErrorCode.REQUEST_TOO_LARGE, refused.message)
        return error_response(422, ErrorCode.SQL_REFUSED, refused.message)
    except ImportTimeoutError:
        _log_import("timeout", len(body), started, None)
        return error_response(
            504,
            ErrorCode.IMPORT_TIMEOUT,
            "Reading the script took too long (more than 3 seconds). Try a smaller script.",
        )
    _log_import("ok", len(body), started, result)
    return JSONResponse(
        status_code=200,
        content={
            "document": result.document,
            "summary": result.summary,
            "report": result.report,
            "dialect": result.dialect,
            "inserts": result.inserts,
        },
    )


# ---- Feature 018: SQL Worksheet query gate ----------------------------------------------------

_worksheet_log = logging.getLogger("schema_engine.worksheet")
#: The query text limit (FR-013, spec edge cases): 100 KB of UTF-8.
MAX_QUERY_BYTES = 100 * 1024
#: The request body limit: the query, JSON escaping and up to 1,000 table names.
MAX_ANALYZE_BODY_BYTES = 512 * 1024


def _analysis_out(analysis: Analysis) -> SqlAnalysis:
    return SqlAnalysis(
        allowed=analysis.allowed,
        issues=[
            SqlIssueOut(
                reason=cast(Any, issue.code),
                message=issue.message,
                position=None
                if issue.position is None
                else SqlPosition(
                    offset=issue.position.offset,
                    line=issue.position.line,
                    column=issue.position.column,
                ),
            )
            for issue in analysis.issues
        ],
    )


def _log_analysis(outcome: str, sql: str, started: float) -> None:
    """Length, fingerprint, outcome and duration only: never the query text (FR-033)."""
    data = sql.encode("utf-8")
    _worksheet_log.info(
        "sql analyze",
        extra={
            "durationMs": round((time.monotonic() - started) * 1000, 1),
            "sqlAnalyze": {
                "outcome": outcome,
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            },
        },
    )


@router.post("/sql/analyze")
async def analyze_sql(request: Request) -> Response:
    """Classifies one worksheet query against the session's tables (feature 018, FR-010, FR-011).

    200 `{allowed, issues}` either way: a refusal is an answer, not an error. The orchestrator
    turns a refusal into 422 for the user.
    """
    started = time.monotonic()
    try:
        body = await _read_limited(request, MAX_ANALYZE_BODY_BYTES)
    except _TooLargeError:
        return error_response(413, ErrorCode.QUERY_TOO_LARGE, "The query is larger than 100 KB.")
    try:
        payload = SqlAnalysisRequest.model_validate_json(body)
    except ValidationError:
        return error_response(
            422, ErrorCode.REQUEST_INVALID, "The body must be {sql, tables} with valid names."
        )
    if len(payload.sql.encode("utf-8")) > MAX_QUERY_BYTES:
        _log_analysis("too_large", payload.sql, started)
        return error_response(413, ErrorCode.QUERY_TOO_LARGE, "The query is larger than 100 KB.")
    tables = frozenset(payload.tables)
    try:
        analysis = await run_in_threadpool(analyze_select, payload.sql, tables)
    except LibraryUnavailableError:
        _worksheet_log.exception("sql analyze: parser unavailable")
        return error_response(
            503, ErrorCode.ENGINE_UNAVAILABLE, "The SQL parser isn't available. Try again later."
        )
    _log_analysis("allowed" if analysis.allowed else analysis.issues[0].code, payload.sql, started)
    return _json(200, _analysis_out(analysis))
