"""FastAPI application factory for the schema engine.

Run with `uvicorn schema_engine.api.app:create_app --factory`. Settings come from environment
variables (see the service README); none is secret.
"""

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from opentelemetry.sdk.trace.export import SpanExporter
from starlette.exceptions import HTTPException as StarletteHTTPException

from schema_engine.api.auth import UnauthenticatedError
from schema_engine.api.correlation import CorrelationMiddleware
from schema_engine.api.errors import ErrorCode, error_response
from schema_engine.api.health import SERVICE
from schema_engine.api.health import router as health_router
from schema_engine.api.routes import router as api_router
from schema_engine.identity import TokenVerifier, parse_callers, write_tokens
from schema_engine.logging import configure_logging
from schema_engine.telemetry import exporter_from_environment, instrument


def _env_path(name: str, default: str) -> Path:
    return Path(os.environ.get(name, default))


@dataclass(frozen=True)
class Settings:
    identity_file: Path = field(
        default_factory=lambda: _env_path("SF_IDENTITY_FILE", "/run/sf-identity/token")
    )
    callers: tuple[str, ...] = field(
        default_factory=lambda: parse_callers(os.environ.get("SF_SERVICE_CALLERS"))
    )
    log_level: str = field(default_factory=lambda: os.environ.get("SF_LOG_LEVEL", "info"))
    configure_logging: bool = False
    span_exporter: SpanExporter | None = field(default_factory=exporter_from_environment)


def create_app(settings: Settings | None = None) -> FastAPI:
    """Builds the app. With no settings (the Uvicorn factory call) it reads the environment and
    configures JSON logging."""
    if settings is None:
        settings = Settings(configure_logging=True)
    if settings.configure_logging:
        configure_logging(SERVICE, settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # New credentials for every start, one per caller; the previous start's tokens stop working.
        app.state.verifier = TokenVerifier(write_tokens(settings.identity_file, settings.callers))
        yield

    app = FastAPI(
        title="SchemaForge schema engine",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,  # the contract lives in packages/contracts, not in the running service
    )
    app.state.verifier = None
    app.include_router(health_router)
    app.include_router(api_router)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        if isinstance(exc, UnauthenticatedError):
            return error_response(401, ErrorCode.UNAUTHENTICATED)
        if exc.status_code == 405:
            return error_response(405, ErrorCode.METHOD_NOT_ALLOWED)
        if exc.status_code == 404:
            return error_response(404, ErrorCode.NOT_FOUND)
        return error_response(500, ErrorCode.INTERNAL_ERROR)

    app.add_middleware(CorrelationMiddleware)
    instrument(app, settings.span_exporter)
    return app
