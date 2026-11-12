"""Correlation IDs, request logs and the last-resort error handler (FR-045, FR-054).

A pure ASGI middleware, outermost in the app, so it also covers unexpected exceptions: those are
logged with their correlation ID and answered with a generic 500 envelope that carries the same
`X-Request-ID`, never with details.
"""

import json
import logging
import re
import time
import uuid
from contextvars import ContextVar
from typing import Any

from opentelemetry import trace
from starlette.types import ASGIApp, Message, Receive, Scope, Send

HEADER = "x-request-id"
# fullmatch: Python's `$` would also accept a final newline (the web container's Caddy and the
# gateway use the same rule).
_VALID = re.compile(r"[A-Za-z0-9._-]{1,64}")

_correlation_id: ContextVar[str] = ContextVar("correlation_id", default="")
access_log = logging.getLogger("schema_engine.access")
error_log = logging.getLogger("schema_engine.error")


def accept_request_id(value: str | None) -> str | None:
    """The incoming ID if it has the allowed form, else None."""
    if value is not None and _VALID.fullmatch(value):
        return value
    return None


def current_correlation_id() -> str:
    return _correlation_id.get()


class CorrelationMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        incoming = _header(scope, HEADER)
        correlation_id = accept_request_id(incoming) or str(uuid.uuid4())
        token = _correlation_id.set(correlation_id)
        # The request's server span (started by the OpenTelemetry middleware around this one).
        trace.get_current_span().set_attribute("schemaforge.correlation_id", correlation_id)
        started = time.perf_counter()
        status = 500
        response_started = False

        async def send_with_id(message: Message) -> None:
            nonlocal status, response_started
            if message["type"] == "http.response.start":
                response_started = True
                status = message["status"]
                headers = [
                    (k, v) for k, v in message.get("headers", []) if k.lower() != b"x-request-id"
                ]
                headers.append((b"x-request-id", correlation_id.encode("ascii")))
                message = {**message, "headers": headers}
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        except Exception:
            # No details reach the client or the log message; the stack trace goes to the log.
            error_log.exception("Unhandled error", extra={"correlationId": correlation_id})
            if not response_started:
                await _send_internal_error(send_with_id, correlation_id)
        finally:
            access_log.info(
                "request",
                extra={
                    "correlationId": correlation_id,
                    "method": scope.get("method", ""),
                    "path": scope.get("path", ""),  # never the query string
                    "status": status,
                    "durationMs": round((time.perf_counter() - started) * 1000, 1),
                    "bodyBytes": _content_length(scope),
                    "caller": scope.get("state", {}).get("caller", "-"),
                },
            )
            _correlation_id.reset(token)


def _header(scope: Scope, name: str) -> str | None:
    for key, value in scope.get("headers", []):
        if key.decode("latin-1").lower() == name:
            decoded: str = value.decode("latin-1")
            return decoded
    return None


def _content_length(scope: Scope) -> int | None:
    raw = _header(scope, "content-length")
    return int(raw) if raw is not None and raw.isdigit() else None


async def _send_internal_error(send: Any, correlation_id: str) -> None:
    body = json.dumps(
        {
            "code": "INTERNAL_ERROR",
            "message": "Something went wrong. Try again later.",
            "correlationId": correlation_id,
        }
    ).encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": 500,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode("ascii")),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})
