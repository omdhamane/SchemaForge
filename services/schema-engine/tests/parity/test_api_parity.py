"""Parity through the HTTP API (T072; SC-003).

Sends every shared fixture through POST /api/v1/validate and compares the outcome with what the
editor is tested against: the expected issue set for semantic fixtures, no issues for valid and
reader fixtures, and the refusal stage from document-reasons.json. Prints a mismatch table and
requires zero mismatches.
"""

from pathlib import Path

from fastapi.testclient import TestClient

from schema_engine.api.app import Settings, create_app
from tests.conftest import FX, fixture_files, read_json

REASONS: dict[str, str] = read_json(FX / "document-reasons.json")["reasons"]


def _expected(folder: str, name: str) -> str:
    if folder in ("invalid-structure", "refused"):
        return f"refused:{REASONS[f'{folder}/{name}']}"
    if folder == "semantic":
        expected = read_json(FX / folder / name.replace(".json", ".expected.json"))
        return " ".join(sorted(f"{e['code']}@{e['targetId']}" for e in expected)) or "-"
    return "-"


def _actual(client: TestClient, folder: str, name: str) -> str:
    response = client.post("/api/v1/validate", content=(FX / folder / name).read_bytes())
    payload = response.json()
    if response.status_code == 422:
        return f"refused:{payload['reason']}"
    if response.status_code != 200:
        return f"http {response.status_code}"
    issues = payload["issues"]
    return " ".join(sorted(f"{i['code']}@{i['targetId']}" for i in issues)) or "-"


def test_every_shared_fixture_matches_through_the_api(tmp_path: Path) -> None:
    token_file = tmp_path / "token"
    cases = [
        (folder, name)
        for folder in ("valid", "reader", "semantic", "invalid-structure", "refused", "perf")
        for name in fixture_files(folder)
    ]
    rows: list[tuple[str, str, str]] = []
    with TestClient(create_app(Settings(identity_file=token_file))) as client:
        client.headers["Authorization"] = "Bearer " + (
            token_file.parent / "gateway" / token_file.name
        ).read_text(encoding="ascii")
        client.headers["Content-Type"] = "application/json"
        for folder, name in cases:
            # The perf model, like valid/ and reader/, must come back with no issues at all.
            expected, actual = _expected(folder, name), _actual(client, folder, name)
            if expected != actual:
                rows.append((f"{folder}/{name}", expected, actual))

    table = "\n".join(
        f"{fixture}\n  expected: {exp}\n  actual:   {act}" for fixture, exp, act in rows
    )
    print(f"{len(cases)} fixtures through the API, {len(rows)} mismatch(es)\n{table}")
    assert len(cases) >= 75
    assert rows == [], table
