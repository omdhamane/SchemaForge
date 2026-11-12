"""POST /api/v1/validate and document refusals on both endpoints (T068; FR-031, FR-040, FR-041)."""

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from schema_engine.api.app import Settings, create_app
from schema_engine.document.parse import MAX_DOCUMENT_BYTES
from tests.conftest import FX, fixture_files, read_json
from tests.contract.openapi_check import assert_matches_contract

VALIDATE = "/api/v1/validate"
GENERATE = "/api/v1/generate-sql"
REASONS: dict[str, str] = read_json(FX / "document-reasons.json")["reasons"]
REFUSED = [
    (folder, name) for folder in ("invalid-structure", "refused") for name in fixture_files(folder)
]


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    token_file = tmp_path / "token"
    with TestClient(create_app(Settings(identity_file=token_file))) as test_client:
        test_client.headers["Authorization"] = "Bearer " + (
            token_file.parent / "gateway" / token_file.name
        ).read_text(encoding="ascii")
        test_client.headers["Content-Type"] = "application/json"
        yield test_client


@pytest.mark.parametrize("name", fixture_files("valid") + fixture_files("reader"))
def test_error_free_fixtures_have_no_issues(client: TestClient, name: str) -> None:
    folder = "valid" if (FX / "valid" / name).exists() else "reader"
    body = (FX / folder / name).read_bytes()
    response = client.post(VALIDATE, content=body)
    assert response.status_code == 200
    assert response.json() == {"issues": [], "summary": {"errors": 0, "warnings": 0}}
    assert_matches_contract(VALIDATE, body, response)


@pytest.mark.parametrize("name", fixture_files("semantic"))
def test_semantic_fixtures_report_their_expected_issues(client: TestClient, name: str) -> None:
    body = (FX / "semantic" / name).read_bytes()
    response = client.post(VALIDATE, content=body)
    assert response.status_code == 200  # validation ran, even when the model has errors
    payload = response.json()
    expected = read_json(FX / "semantic" / name.replace(".json", ".expected.json"))
    assert sorted(f"{i['code']} {i['targetId']}" for i in payload["issues"]) == sorted(
        f"{e['code']} {e['targetId']}" for e in expected
    )
    errors = sum(1 for i in payload["issues"] if i["severity"] == "error")
    assert payload["summary"] == {"errors": errors, "warnings": len(payload["issues"]) - errors}
    assert_matches_contract(VALIDATE, body, response)


@pytest.mark.parametrize("path", [VALIDATE, GENERATE])
@pytest.mark.parametrize(("folder", "name"), REFUSED, ids=[f"{f}/{n}" for f, n in REFUSED])
def test_refused_documents(client: TestClient, path: str, folder: str, name: str) -> None:
    body = (FX / folder / name).read_bytes()
    response = client.post(path, content=body, headers={"X-Request-ID": "doc-1"})
    assert response.status_code == 422
    payload = response.json()
    assert payload["code"] == "DOCUMENT_REFUSED"
    assert payload["reason"] == REASONS[f"{folder}/{name}"]
    assert payload["correlationId"] == "doc-1"
    if payload["reason"] == "SCHEMA_VIOLATION":
        assert isinstance(payload["path"], str)
    else:
        assert "path" not in payload
    assert_matches_contract(path, body, response)


@pytest.mark.parametrize("path", [VALIDATE, GENERATE])
def test_one_byte_over_ten_megabytes_is_refused_before_parsing(
    client: TestClient, path: str
) -> None:
    body = b"\xff" * (MAX_DOCUMENT_BYTES + 1)  # not even UTF-8: size is checked first
    response = client.post(path, content=body, headers={"X-Request-ID": "big-1"})
    assert response.status_code == 413
    assert response.json() == {
        "code": "DOCUMENT_TOO_LARGE",
        "message": "The file is larger than 10 MB.",
        "correlationId": "big-1",
    }
    assert_matches_contract(path, b"{}", response)


def test_a_document_of_exactly_ten_megabytes_is_accepted(client: TestClient) -> None:
    body = (FX / "valid" / "minimal.json").read_bytes()
    padded = body + b" " * (MAX_DOCUMENT_BYTES - len(body))
    response = client.post(VALIDATE, content=padded)
    assert response.status_code == 200
