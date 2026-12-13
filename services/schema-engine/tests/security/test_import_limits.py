"""T036, T013, T040 (feature 007; FR-010, FR-050 - FR-056, SC-005, SC-007, Constitution V.6):
the import endpoint's limits through HTTP, hostile inputs, the no-database guarantee, and logs
that never contain the script."""

import ast
import json
import logging
import threading
import time
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import schema_engine.sqlimport as sqlimport_package
from schema_engine.api.app import Settings, create_app
from schema_engine.sqlimport import import_sql
from schema_engine.sqlimport.limits import (
    MAX_BYTES,
    MAX_STATEMENTS,
    Deadline,
    ImportRefusedError,
    ImportTimeoutError,
)
from tests.conftest import CONTRACTS
from tests.contract.openapi_check import openapi

PATH = "/api/v1/import-sql"
TEXT = {"Content-Type": "text/plain; charset=utf-8"}


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    token_file = tmp_path / "token"
    with TestClient(create_app(Settings(identity_file=token_file))) as test_client:
        test_client.headers["Authorization"] = "Bearer " + (
            token_file.parent / "gateway" / token_file.name
        ).read_text(encoding="ascii")
        yield test_client


def _matches_contract(body: bytes, response: object) -> None:
    from openapi_core.testing import MockRequest, MockResponse

    resp = response  # httpx.Response
    request = MockRequest(
        "http://127.0.0.1:8081", "post", PATH, data=body, content_type="text/plain"
    )
    mock = MockResponse(
        data=resp.content,  # type: ignore[attr-defined]
        status_code=resp.status_code,  # type: ignore[attr-defined]
        headers=dict(resp.headers),  # type: ignore[attr-defined]
        content_type="application/json",
    )
    openapi().validate_response(request, mock)


# ---- contract and API --------------------------------------------------------------------------


def test_golden_script_returns_a_result_matching_the_contract(client: TestClient) -> None:
    body = (CONTRACTS / "fixtures" / "sql" / "v1" / "valid" / "composite-fk.sql").read_bytes()
    response = client.post(PATH, content=body, headers=TEXT)
    assert response.status_code == 200
    data = response.json()
    assert data["summary"]["tables"] == 2 and data["report"] == []
    _matches_contract(body, response)


def test_import_fixture_with_a_report_matches_the_contract(client: TestClient) -> None:
    body = (CONTRACTS / "fixtures" / "sql-import" / "v1" / "unsupported" / "mixed.sql").read_bytes()
    response = client.post(PATH, content=body, headers=TEXT)
    assert response.status_code == 200
    _matches_contract(body, response)


def test_credential_is_required(tmp_path: Path) -> None:
    with TestClient(create_app(Settings(identity_file=tmp_path / "token"))) as anonymous:
        assert anonymous.post(PATH, content=b"", headers=TEXT).status_code == 401


def test_sql_server_fixture_through_http_matches_the_contract(client: TestClient) -> None:
    """Feature 012 (FR-011): auto-detected, and the dialect in the response."""
    body = (
        CONTRACTS / "fixtures" / "sql-import" / "v1" / "dialect" / "sql-server-shop.sql"
    ).read_bytes()
    response = client.post(PATH, content=body, headers=TEXT)
    assert response.status_code == 200
    assert response.json()["dialect"] == "sqlserver"
    assert response.json()["summary"]["tables"] == 5
    _matches_contract(body, response)
    chosen = client.post(PATH + "?dialect=postgresql", content=body, headers=TEXT)
    assert chosen.json()["dialect"] == "postgresql"
    assert chosen.json()["report"][0]["code"] == "SF-I015"


def test_an_unknown_dialect_is_refused(client: TestClient) -> None:
    response = client.post(
        PATH + "?dialect=oracle", content=b"CREATE TABLE t (id int);", headers=TEXT
    )
    assert response.status_code == 422
    assert response.json()["code"] == "SQL_REFUSED"


def test_wrong_media_type(client: TestClient) -> None:
    response = client.post(PATH, content=b"{}", headers={"Content-Type": "application/json"})
    assert response.status_code == 415
    _matches_contract(b"{}", response)


# ---- refusals over HTTP ------------------------------------------------------------------------


def test_too_large(client: TestClient) -> None:
    body = b"-" * (MAX_BYTES + 1)
    response = client.post(PATH, content=body, headers=TEXT)
    assert response.status_code == 413
    assert response.json()["code"] == "REQUEST_TOO_LARGE"
    assert "1 MB" in response.json()["message"]


@pytest.mark.parametrize(
    "body",
    [b";" * (MAX_STATEMENTS + 1), b"a\x00", b"\xff", b"\xed\xa0\x80"],
    ids=["too-many-statements", "nul", "invalid-utf8", "lone-surrogate"],
)
def test_refused(client: TestClient, body: bytes) -> None:
    response = client.post(PATH, content=body, headers=TEXT)
    assert response.status_code == 422
    assert response.json()["code"] == "SQL_REFUSED"
    _matches_contract(body, response)


def test_timeout_is_504(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    def slow(_data: bytes, **_options: object) -> None:
        raise ImportTimeoutError

    monkeypatch.setattr("schema_engine.api.routes.import_sql", slow)
    response = client.post(PATH, content=b"CREATE TABLE t ();", headers=TEXT)
    assert response.status_code == 504
    assert response.json()["code"] == "IMPORT_TIMEOUT"


# ---- hostile inputs ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "(" * (MAX_BYTES - 64),
        "/*" * (MAX_BYTES // 2 - 64),
        "CREATE TABLE " + "x" * (MAX_BYTES - 64),
        "$a$" + "x" * (MAX_BYTES - 64),
        "CREATE TABLE t (" + "a int," * 100_000 + "b int);",
        "'" + "''" * (MAX_BYTES // 2 - 64),
        # Feature 012 (SQL Server rules): brackets, GO lines, statements without `;`.
        "[" + "x" * (MAX_BYTES - 64),
        "[a]" * (MAX_BYTES // 3 - 64),
        "GO\n" * (MAX_BYTES // 3 - 64),
        "CREATE TABLE [t] (" + "[a] int," * 100_000 + "[b] int)\nGO",
        "SET NOCOUNT ON\n" * (MAX_BYTES // 15 - 64),
    ],
    ids=[
        "parentheses", "comments", "long-identifier", "open-dollar", "wide-table", "quotes",
        "open-bracket", "brackets", "go-lines", "wide-t-sql-table", "statements-without-semicolon",
    ],
)  # fmt: skip
@pytest.mark.parametrize("dialect", ["auto", "postgresql", "sqlserver"])
def test_hostile_input_finishes_within_the_limit(text: str, dialect: str) -> None:
    """Read, refused or stopped by the deadline: within the limit (plus a check interval)."""
    started = time.monotonic()
    try:
        result = import_sql(text.encode(), dialect=dialect)
        assert isinstance(result.report, list)
    except (ImportTimeoutError, ImportRefusedError):
        pass
    assert time.monotonic() - started < 3.5


def test_the_deadline_stops_parsing() -> None:
    with pytest.raises(ImportTimeoutError):
        import_sql(("CREATE TABLE t (a int);" * 2000).encode(), deadline=Deadline(0.0))


def test_other_requests_keep_answering_during_an_import(client: TestClient) -> None:
    body = ("CREATE TABLE t (" + "a int," * 60_000 + "b int);").encode()
    worker = threading.Thread(target=lambda: client.post(PATH, content=body, headers=TEXT))
    worker.start()
    started = time.monotonic()
    health = client.get("/health/live")
    elapsed = time.monotonic() - started
    worker.join()
    assert health.status_code == 200
    assert elapsed < 1.0


# ---- never executes SQL (SC-007) ---------------------------------------------------------------

_FORBIDDEN = {"subprocess", "socket", "sqlite3", "psycopg", "psycopg2", "asyncpg", "pg8000", "os"}


def test_import_package_has_no_database_process_or_network_imports() -> None:
    package = Path(sqlimport_package.__file__).parent
    for source in package.glob("*.py"):
        tree = ast.parse(source.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            names: list[str] = []
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module:
                names = [node.module]
            for name in names:
                assert name.split(".")[0] not in _FORBIDDEN, f"{source.name} imports {name}"


# ---- logs (FR-056) -----------------------------------------------------------------------------


def test_log_line_has_counts_and_never_the_script(
    client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    secret = "secret_table_name_4711"
    with caplog.at_level(logging.INFO, logger="schema_engine.import"):
        client.post(PATH, content=f"CREATE TABLE {secret} (id int);".encode(), headers=TEXT)
    records = [r for r in caplog.records if r.name == "schema_engine.import"]
    assert records
    details = records[-1].sqlImport  # type: ignore[attr-defined]
    assert details["outcome"] == "ok" and details["tables"] == 1 and details["bytes"] > 0
    assert hasattr(records[-1], "durationMs")
    everything = json.dumps([r.__dict__ for r in records], default=str)
    assert secret not in everything
