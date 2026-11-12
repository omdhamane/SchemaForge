"""POST /api/v1/generate-sql refuses models with errors (T058; FR-021, FR-041, SC-004)."""

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from schema_engine.api.app import Settings, create_app
from schema_engine.document.parse import parse_document
from schema_engine.validation.engine import validate
from tests.conftest import FX, fixture_files, read_json
from tests.contract.openapi_check import assert_matches_contract

PATH = "/api/v1/generate-sql"


def fixtures_with_errors() -> list[str]:
    return [
        name
        for name in fixture_files("semantic")
        if any(
            i.severity == "error"
            for i in validate(parse_document((FX / "semantic" / name).read_bytes()))
        )
    ]


WITH_ERRORS = fixtures_with_errors()


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    token_file = tmp_path / "token"
    with TestClient(create_app(Settings(identity_file=token_file))) as test_client:
        test_client.headers["Authorization"] = "Bearer " + (
            token_file.parent / "gateway" / token_file.name
        ).read_text(encoding="ascii")
        test_client.headers["Content-Type"] = "application/json"
        yield test_client


def test_the_error_fixtures_include_the_nul_cases() -> None:
    assert {"v006-nul-in-name.json", "v040-nul-in-default.json", "error-and-warning.json"} <= set(
        WITH_ERRORS
    )
    assert len(WITH_ERRORS) >= 25


@pytest.mark.parametrize("name", WITH_ERRORS)
def test_refuses_with_every_issue_and_no_script(client: TestClient, name: str) -> None:
    body = (FX / "semantic" / name).read_bytes()
    response = client.post(PATH, content=body, headers={"X-Request-ID": f"refuse-{len(name)}"})
    assert response.status_code == 422
    payload = response.json()
    assert payload["code"] == "MODEL_INVALID"
    assert payload["correlationId"] == f"refuse-{len(name)}"
    expected = read_json(FX / "semantic" / name.replace(".json", ".expected.json"))
    assert sorted(f"{i['code']} {i['targetId']}" for i in payload["issues"]) == sorted(
        f"{e['code']} {e['targetId']}" for e in expected
    )
    errors = sum(1 for i in payload["issues"] if i["severity"] == "error")
    assert payload["summary"] == {"errors": errors, "warnings": len(payload["issues"]) - errors}
    assert "sql" not in payload  # no script field
    assert "CREATE TABLE" not in response.text
    assert_matches_contract(PATH, body, response)


def test_error_and_warning_lists_both_errors_first(client: TestClient) -> None:
    body = (FX / "semantic" / "error-and-warning.json").read_bytes()
    payload = client.post(PATH, content=body).json()
    assert [(i["code"], i["severity"]) for i in payload["issues"]] == [
        ("SF-V062", "error"),
        ("SF-V012", "warning"),
    ]
    assert payload["message"] == "SQL can't be generated: the model has 1 error."
