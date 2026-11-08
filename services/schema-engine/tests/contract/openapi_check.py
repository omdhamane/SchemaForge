"""Validates engine responses against packages/contracts/openapi/schema-engine.v1.yaml (V.4)."""

from functools import cache
from typing import Any

from openapi_core import OpenAPI
from openapi_core.testing import MockRequest, MockResponse

from tests.conftest import CONTRACTS

SERVER = "http://127.0.0.1:8081"  # the document's server URL


@cache
def openapi() -> OpenAPI:
    return OpenAPI.from_file_path(str(CONTRACTS / "openapi" / "schema-engine.v1.yaml"))


def assert_matches_contract(path: str, request_body: bytes, response: Any) -> None:
    """Raises if the response (status, headers, body) doesn't match the documented operation."""
    request = MockRequest(SERVER, "post", path, data=request_body, content_type="application/json")
    mock = MockResponse(
        data=response.content,
        status_code=response.status_code,
        headers=dict(response.headers),
        content_type=response.headers.get("content-type", "application/json"),
    )
    openapi().validate_response(request, mock)
