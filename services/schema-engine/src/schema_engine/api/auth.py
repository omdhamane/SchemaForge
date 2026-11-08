"""FastAPI dependency that admits only the API gateway (FR-044, Constitution IV.1).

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
    if verifier is None or not verifier.verify(request.headers.get("authorization")):
        raise UnauthenticatedError
