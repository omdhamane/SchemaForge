"""Document parsing parity with the editor (T016, FR-031; contracts/document-parsing.md).

Same folders and the same manifest as apps/web/tests/contract/document-fixtures.test.ts.
"""

import pytest

from schema_engine.document.parse import DocumentRefusedError, parse_document
from tests.conftest import FX, fixture_files, read_json

REASONS: dict[str, str] = read_json(FX / "document-reasons.json")["reasons"]

ACCEPTED = [
    (folder, name) for folder in ("valid", "reader", "semantic") for name in fixture_files(folder)
]
REFUSED = [
    (folder, name) for folder in ("invalid-structure", "refused") for name in fixture_files(folder)
]


def test_fixture_folders_are_not_empty() -> None:
    assert len(ACCEPTED) >= 20
    assert len(REFUSED) == len(REASONS)


@pytest.mark.parametrize(("folder", "name"), ACCEPTED, ids=[f"{f}/{n}" for f, n in ACCEPTED])
def test_accepts(folder: str, name: str) -> None:
    parse_document((FX / folder / name).read_bytes())


@pytest.mark.parametrize(("folder", "name"), REFUSED, ids=[f"{f}/{n}" for f, n in REFUSED])
def test_refuses_at_the_manifest_stage(folder: str, name: str) -> None:
    with pytest.raises(DocumentRefusedError) as caught:
        parse_document((FX / folder / name).read_bytes())
    assert caught.value.refusal.reason == REASONS[f"{folder}/{name}"]


def test_accepts_the_perf_fixture() -> None:
    perf = sorted((FX / "perf").glob("*.json"))
    assert perf, "perf fixture missing"
    for path in perf:
        parse_document(path.read_bytes())
