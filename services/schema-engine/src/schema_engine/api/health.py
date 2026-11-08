"""`/health/live` and `/health/ready` (Constitution VII.1, FR-053)."""

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

SERVICE = "schemaforge-schema-engine"
router = APIRouter()


@router.get("/health/live")
def live() -> dict[str, str]:
    """The process is up and serving HTTP."""
    return {"status": "ok", "service": SERVICE}


@router.get("/health/ready")
def ready(request: Request) -> JSONResponse:
    """Ready once this start's service credential has been written."""
    if getattr(request.app.state, "verifier", None) is None:
        return JSONResponse(status_code=503, content={"status": "unavailable", "service": SERVICE})
    return JSONResponse(status_code=200, content={"status": "ok", "service": SERVICE})
