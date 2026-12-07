"""Validation parity with the editor (T023, FR-030, SC-003).

Same assertions as apps/web/tests/contract/semantic-fixtures.test.ts: the sorted list of
`code targetId columnId` triples (duplicates count; `columnId` only for data issues, feature 010)
equals the fixture's expectation, and every error-free fixture produces no issues.
"""

import re

import pytest

from schema_engine.document.parse import parse_document
from schema_engine.validation.engine import validate
from tests.conftest import FX, REPO_ROOT, fixture_files, read_json

SEMANTIC = fixture_files("semantic")
VALID = fixture_files("valid")
READER = fixture_files("reader")


def _pairs(items: list[tuple[str, str, str | None]]) -> list[str]:
    return sorted(f"{code} {target} {column or ''}" for code, target, column in items)


def test_there_are_semantic_fixtures() -> None:
    assert len(SEMANTIC) >= 30


@pytest.mark.parametrize("name", SEMANTIC)
def test_semantic_fixture_issues_match(name: str) -> None:
    model = parse_document((FX / "semantic" / name).read_bytes())
    expected = read_json(FX / "semantic" / name.replace(".json", ".expected.json"))
    actual = [(i.code, i.target_id, i.column_id) for i in validate(model)]
    assert _pairs(actual) == _pairs(
        [(e["code"], e["targetId"], e.get("columnId")) for e in expected]
    )


@pytest.mark.parametrize(
    ("folder", "name"), [("valid", n) for n in VALID] + [("reader", n) for n in READER]
)
def test_error_free_fixtures_have_no_issues(folder: str, name: str) -> None:
    model = parse_document((FX / folder / name).read_bytes())
    assert validate(model) == []


def test_perf_fixture_has_no_errors() -> None:
    for path in sorted((FX / "perf").glob("*.json")):
        issues = validate(parse_document(path.read_bytes()))
        assert [i for i in issues if i.severity == "error"] == []


def test_every_catalogue_code_is_implemented_and_covered() -> None:
    catalogue = (
        REPO_ROOT / "specs" / "001-visual-schema-editor" / "contracts" / "validation-rules.md"
    ).read_text(encoding="utf-8")
    codes = set(re.findall(r"SF-V\d{3}", catalogue))
    covered = {
        e["code"]
        for name in SEMANTIC
        for e in read_json(FX / "semantic" / name.replace(".json", ".expected.json"))
    }
    assert codes == covered
