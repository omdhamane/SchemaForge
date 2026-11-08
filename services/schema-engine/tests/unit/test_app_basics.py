"""Health, error envelope, correlation IDs and request logs.

T028; FR-041, FR-045, FR-053, FR-054.
"""

import json
import logging
import re
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from schema_engine.api.app import Settings, create_app

UUID4 = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    app = create_app(Settings(identity_file=tmp_path / "token"))

    @app.get("/boom")
    def boom() -> None:
        raise RuntimeError("secret detail that must not reach the client")

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


class TestHealth:
    def test_live(self, client: TestClient) -> None:
        response = client.get("/health/live")
        assert response.status_code == 200
        assert response.json() == {"status": "ok", "service": "schemaforge-schema-engine"}

    def test_ready_after_the_token_is_written(self, client: TestClient) -> None:
        response = client.get("/health/ready")
        assert response.status_code == 200
        assert response.json()["status"] == "ok"

    def test_not_ready_before_startup(self, tmp_path: Path) -> None:
        # Without the context manager the lifespan (which writes the token) doesn't run.
        app = create_app(Settings(identity_file=tmp_path / "token"))
        response = TestClient(app).get("/health/ready")
        assert response.status_code == 503
        assert response.json()["status"] == "unavailable"


class TestErrorEnvelope:
    def test_unknown_path(self, client: TestClient) -> None:
        response = client.get("/nope", headers={"X-Request-ID": "req-404"})
        assert response.status_code == 404
        assert response.json() == {
            "code": "NOT_FOUND",
            "message": "Not found.",
            "correlationId": "req-404",
        }

    def test_wrong_method(self, client: TestClient) -> None:
        response = client.delete("/health/live")
        assert response.status_code == 405
        assert response.json()["code"] == "METHOD_NOT_ALLOWED"

    def test_unexpected_exception_gives_a_generic_500(self, client: TestClient) -> None:
        response = client.get("/boom", headers={"X-Request-ID": "req-500"})
        assert response.status_code == 500
        body = response.json()
        assert body == {
            "code": "INTERNAL_ERROR",
            "message": "Something went wrong. Try again later.",
            "correlationId": "req-500",
        }
        assert response.headers["X-Request-ID"] == "req-500"
        assert "secret" not in response.text


class TestCorrelationId:
    @pytest.mark.parametrize("value", ["abc", "A.b_c-1", "x" * 64])
    def test_keeps_a_valid_incoming_id(self, client: TestClient, value: str) -> None:
        response = client.get("/health/live", headers={"X-Request-ID": value})
        assert response.headers["X-Request-ID"] == value

    @pytest.mark.parametrize("value", ["", "x" * 65, "has space", "semi;colon", "slash/"])
    def test_replaces_an_invalid_id_with_a_uuid4(self, client: TestClient, value: str) -> None:
        response = client.get("/health/live", headers={"X-Request-ID": value})
        assert UUID4.fullmatch(response.headers["X-Request-ID"])

    def test_generates_one_when_missing(self, client: TestClient) -> None:
        first = client.get("/health/live").headers["X-Request-ID"]
        second = client.get("/health/live").headers["X-Request-ID"]
        assert uuid.UUID(first).version == 4
        assert first != second

    def test_trailing_newline_is_not_a_valid_id(self, client: TestClient) -> None:
        # httpx refuses to send a header with a newline, so test the validator itself.
        from schema_engine.api.correlation import accept_request_id

        assert accept_request_id("abc") == "abc"
        assert accept_request_id("abc\n") is None


class TestRequestLog:
    def test_one_json_line_per_request_without_query_or_headers(
        self, client: TestClient, caplog: pytest.LogCaptureFixture
    ) -> None:
        caplog.set_level(logging.INFO, logger="schema_engine.access")
        client.get(
            "/health/live?token=SECRET",
            headers={"X-Request-ID": "req-log", "Cookie": "c=SECRET"},
        )
        records = [r for r in caplog.records if r.name == "schema_engine.access"]
        assert len(records) == 1
        from schema_engine.logging import JsonFormatter

        line = json.loads(JsonFormatter("schemaforge-schema-engine").format(records[0]))
        assert line["correlationId"] == "req-log"
        assert line["method"] == "GET"
        assert line["path"] == "/health/live"
        assert line["status"] == 200
        assert isinstance(line["durationMs"], (int, float))
        assert line["service"] == "schemaforge-schema-engine"
        assert {"time", "level", "msg", "bodyBytes"} <= line.keys()
        assert "SECRET" not in json.dumps(line)
