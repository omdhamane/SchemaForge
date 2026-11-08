"""Golden SQL files (T040; FR-023, SC-002, Constitution V.3).

Every fixture without validation errors has a committed golden script, and the engine's output
equals it byte for byte. On a mismatch the actual output is written next to the golden as
`<name>.sql.actual` for review; goldens are never regenerated in bulk.
"""

from pathlib import Path

import pytest

from schema_engine.document.parse import parse_document
from schema_engine.sqlgen.generate import generate_sql
from schema_engine.validation.engine import validate
from tests.conftest import CONTRACTS, FX, fixture_files

GOLDEN = CONTRACTS / "fixtures" / "sql" / "v1"


def error_free_fixtures() -> list[tuple[str, str]]:
    """(group, name) of every fixture with zero validation errors."""
    found: list[tuple[str, str]] = []
    for group in ("valid", "semantic", "perf"):
        for name in fixture_files(group):
            model = parse_document((FX / group / name).read_bytes())
            if not any(issue.severity == "error" for issue in validate(model)):
                found.append((group, name))
    return found


CASES = error_free_fixtures()


def golden_path(group: str, name: str) -> Path:
    return GOLDEN / group / name.replace(".json", ".sql")


def test_every_error_free_fixture_has_a_golden() -> None:
    missing = [f"{g}/{n}" for g, n in CASES if not golden_path(g, n).is_file()]
    assert missing == [], f"missing golden SQL files: {missing}"


def test_there_is_no_golden_without_a_fixture() -> None:
    expected = {golden_path(g, n) for g, n in CASES}
    orphans = sorted(str(p.relative_to(GOLDEN)) for p in GOLDEN.rglob("*.sql") if p not in expected)
    assert orphans == []


@pytest.mark.parametrize(("group", "name"), CASES, ids=[f"{g}/{n}" for g, n in CASES])
def test_output_equals_golden(group: str, name: str) -> None:
    golden = golden_path(group, name)
    if not golden.is_file():
        pytest.fail(f"no golden file {golden.relative_to(GOLDEN)}")
    actual = generate_sql(parse_document((FX / group / name).read_bytes())).encode("utf-8")
    actual_path = golden.with_suffix(".sql.actual")
    if actual != golden.read_bytes():
        actual_path.write_bytes(actual)
        pytest.fail(f"output differs from {golden.name}; see {actual_path.name}")
    actual_path.unlink(missing_ok=True)
