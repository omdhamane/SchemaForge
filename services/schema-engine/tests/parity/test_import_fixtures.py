"""T024 (feature 007; FR-030 - FR-036, SC-004): each import fixture in packages/contracts yields
exactly its expected summary, report and tables. Read directly, never copied."""

from pathlib import Path

import pytest

from schema_engine.sqlimport import import_sql
from tests.conftest import CONTRACTS, read_json

IMPORT_FX = CONTRACTS / "fixtures" / "sql-import" / "v1"
SCRIPTS = sorted(IMPORT_FX.rglob("*.sql"))


def test_the_fixture_set_is_present() -> None:
    assert len(SCRIPTS) >= 8


@pytest.mark.parametrize("script", SCRIPTS, ids=lambda p: p.relative_to(IMPORT_FX).as_posix())
def test_fixture(script: Path) -> None:
    expected = read_json(script.with_suffix(".expected.json"))
    result = import_sql(script.read_bytes())
    assert result.summary == expected["summary"]
    assert [{k: v for k, v in i.items() if k != "message"} for i in result.report] == expected[
        "report"
    ]
    assert {
        t["name"]: [c["name"] for c in t["columns"]] for t in result.document["schema"]["tables"]
    } == expected["tables"]
