"""POST /api/v1/sql/analyze (feature 018, FR-010, FR-011, FR-033)."""

import json
import logging
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from schema_engine.api.app import Settings, create_app
from tests.contract.openapi_check import assert_matches_contract

PATH = "/api/v1/sql/analyze"
TABLES = ["users", "orders"]


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    token_file = tmp_path / "token"
    with TestClient(create_app(Settings(identity_file=token_file))) as test_client:
        test_client.headers["Authorization"] = "Bearer " + (
            token_file.parent / "orchestrator" / token_file.name
        ).read_text(encoding="ascii")
        yield test_client


def _post(client: TestClient, payload: object) -> tuple[bytes, object]:
    body = json.dumps(payload).encode()
    return body, client.post(PATH, content=body, headers={"Content-Type": "application/json"})


@pytest.mark.pg_query
def test_allowed_query(client: TestClient) -> None:
    body, response = _post(client, {"sql": "SELECT * FROM users", "tables": TABLES})
    assert response.status_code == 200  # type: ignore[attr-defined]
    assert response.json() == {"allowed": True, "issues": []}  # type: ignore[attr-defined]
    assert_matches_contract(PATH, body, response)


@pytest.mark.pg_query
def test_refused_query_carries_reason_and_position(
    client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    sql = "SELECT 1;\nDELETE FROM users"
    with caplog.at_level(logging.INFO, logger="schema_engine.worksheet"):
        body, response = _post(client, {"sql": sql, "tables": TABLES})
    assert response.status_code == 200  # type: ignore[attr-defined]
    payload = response.json()  # type: ignore[attr-defined]
    assert payload["allowed"] is False
    assert payload["issues"][0]["reason"] == "multiple"
    assert payload["issues"][0]["position"] == {"offset": 10, "line": 2, "column": 1}
    assert_matches_contract(PATH, body, response)
    # Never the query text in the logs (FR-033): only its length and fingerprint.
    assert "DELETE" not in caplog.text
    record = next(r for r in caplog.records if r.getMessage() == "sql analyze")
    assert record.sqlAnalyze["outcome"] == "multiple"  # type: ignore[attr-defined]
    assert record.sqlAnalyze["bytes"] == len(sql)  # type: ignore[attr-defined]


def test_query_over_100_kb_is_refused(client: TestClient) -> None:
    body, response = _post(client, {"sql": "SELECT 1" + " " * 102_400, "tables": TABLES})
    assert response.status_code == 413  # type: ignore[attr-defined]
    assert response.json()["code"] == "QUERY_TOO_LARGE"  # type: ignore[attr-defined]
    assert_matches_contract(PATH, body, response)


def test_malformed_body_is_refused(client: TestClient) -> None:
    body, response = _post(client, {"sql": "SELECT 1", "tables": ["x" * 64]})
    assert response.status_code == 422  # type: ignore[attr-defined]
    assert response.json()["code"] == "REQUEST_INVALID"  # type: ignore[attr-defined]
    assert_matches_contract(PATH, body, response)


def test_service_identity_is_required(tmp_path: Path) -> None:
    with TestClient(create_app(Settings(identity_file=tmp_path / "token"))) as anonymous:
        response = anonymous.post(PATH, json={"sql": "SELECT 1", "tables": []})
    assert response.status_code == 401
