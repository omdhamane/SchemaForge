"""POST /api/v1/generate-sql, success path (T046; FR-040, FR-021, Constitution V.4)."""

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from schema_engine.api.app import Settings, create_app
from tests.conftest import CONTRACTS, FX
from tests.contract.openapi_check import assert_matches_contract

PATH = "/api/v1/generate-sql"
GOLDEN = CONTRACTS / "fixtures" / "sql" / "v1"


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    token_file = tmp_path / "token"
    with TestClient(create_app(Settings(identity_file=token_file))) as test_client:
        test_client.headers["Authorization"] = "Bearer " + (
            token_file.parent / "gateway" / token_file.name
        ).read_text(encoding="ascii")
        yield test_client


@pytest.mark.parametrize("name", ["junction-table", "cycles-multiple", "default-with-backslash"])
def test_valid_fixture_returns_its_golden_script(client: TestClient, name: str) -> None:
    body = (FX / "valid" / f"{name}.json").read_bytes()
    response = client.post(PATH, content=body, headers={"Content-Type": "application/json"})
    assert response.status_code == 200
    payload = response.json()
    assert payload == {
        "sql": (GOLDEN / "valid" / f"{name}.sql").read_text(encoding="utf-8"),
        "warnings": [],
    }
    assert_matches_contract(PATH, body, response)


def test_warning_only_fixture_returns_the_script_with_every_warning(client: TestClient) -> None:
    body = (FX / "semantic" / "injection-names.json").read_bytes()
    response = client.post(
        PATH, content=body, headers={"Content-Type": "application/json", "X-Request-ID": "w-1"}
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["sql"] == (GOLDEN / "semantic" / "injection-names.sql").read_text("utf-8")
    assert len(payload["warnings"]) == 12
    assert {w["code"] for w in payload["warnings"]} == {"SF-V004"}
    first = payload["warnings"][0]
    assert set(first) == {"code", "severity", "targetKind", "targetId", "tableId", "message"}
    assert first["severity"] == "warning"
    assert response.headers["X-Request-ID"] == "w-1"
    assert_matches_contract(PATH, body, response)


def test_requires_the_service_credential(client: TestClient) -> None:
    body = (FX / "valid" / "minimal.json").read_bytes()
    for auth in ["", "Bearer wrong"]:
        response = client.post(
            PATH, content=body, headers={"Content-Type": "application/json", "Authorization": auth}
        )
        assert response.status_code == 401
        assert response.json()["code"] == "UNAUTHENTICATED"
