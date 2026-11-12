"""FastAPI dependency that admits only the engine's allowed callers (FR-044, IV.1; ADR-0014).

Used on every `/api/v1/*` route; health endpoints stay open for the container health check.
Missing, malformed and wrong credentials get the same answer, so a caller learns nothing.
"""

from fastapi import HTTPException, Request

from schema_engine.identity import TokenVerifier


class UnauthenticatedError(HTTPException):
    def __init__(self) -> None:
        super().__init__(status_code=401)


def require_service_identity(request: Request) -> None:
    verifier: TokenVerifier | None = getattr(request.app.state, "verifier", None)
    caller = verifier.verify(request.headers.get("authorization")) if verifier else None
    if caller is None:
        raise UnauthenticatedError
    # The request log line names the calling service (ADR-0014); see correlation.py.
    request.scope.setdefault("state", {})["caller"] = caller
