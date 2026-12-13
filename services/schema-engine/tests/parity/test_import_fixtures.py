"""T024 (feature 007; FR-030 - FR-036, SC-004): each import fixture in packages/contracts yields
exactly its expected summary, report and tables. Read directly, never copied.

Feature 012 (FR-014, SC-001): a fixture with a `<name>.model.json` must also yield exactly that
model document, with element IDs replaced by `<prefix>_<n>` in order of first appearance.
"""

import re
from pathlib import Path
from typing import Any

import pytest

from schema_engine.sqlimport import import_sql
from tests.conftest import CONTRACTS, read_json

IMPORT_FX = CONTRACTS / "fixtures" / "sql-import" / "v1"
SCRIPTS = sorted(IMPORT_FX.rglob("*.sql"))
_ID = re.compile(r"^(tbl|col|pk|uq|fk|idx)_[0-9A-HJKMNP-TV-Z]{26}$")


def normalize_ids(value: Any, seen: dict[str, str] | None = None) -> Any:
    """IDs are random per import: `tbl_01J…` → `tbl_1`, `tbl_2`, … in order of appearance."""
    seen = {} if seen is None else seen
    if isinstance(value, dict):
        return {k: normalize_ids(v, seen) for k, v in value.items()}
    if isinstance(value, list):
        return [normalize_ids(v, seen) for v in value]
    if isinstance(value, str) and _ID.match(value):
        if value not in seen:
            prefix = value.split("_")[0]
            seen[value] = (
                f"{prefix}_{sum(1 for v in seen.values() if v.startswith(prefix + '_')) + 1}"
            )
        return seen[value]
    return value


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
    model = script.with_suffix(".model.json")
    if model.exists():
        assert normalize_ids(result.document) == read_json(model)


def test_the_sql_server_fixture_has_a_complete_expected_model() -> None:
    assert (IMPORT_FX / "dialect" / "sql-server-shop.model.json").exists()
