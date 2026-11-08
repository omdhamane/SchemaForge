"""Derived names equal the shared naming fixtures exactly (T018, FR-032, SC-003).

Same files as apps/web/tests/contract/naming-fixtures.test.ts.
"""

import json

import pytest

from schema_engine.document.parse import parse_document
from schema_engine.validation.naming import derive_names, needs_quoting
from schema_engine.validation.text import utf8_len
from tests.conftest import CONTRACTS, read_json

NAMING_DIR = CONTRACTS / "fixtures" / "naming"
CASES = sorted(p.name for p in NAMING_DIR.glob("*.json"))


def test_naming_fixtures_exist() -> None:
    assert len(CASES) >= 8


@pytest.mark.parametrize("case", CASES)
def test_derived_names_match(case: str) -> None:
    fixture = read_json(NAMING_DIR / case)
    model = parse_document(json.dumps(fixture["model"]).encode("utf-8"))
    derived = derive_names(model)
    assert derived == fixture["expected"]
    for name in derived.values():
        assert utf8_len(name) <= 63


class TestNeedsQuoting:
    @pytest.mark.parametrize("name", ["customer", "_x", "order_item", "a$b", "t1", "customer_pkey"])
    def test_plain_names(self, name: str) -> None:
        assert not needs_quoting(name)

    @pytest.mark.parametrize(
        "name",
        [
            "Customer",
            "1abc",
            "with space",
            'say"hi',
            "semi;colon",
            "",
            "order",
            "user",
            "select",
            "caf" + chr(0xE9),
            # JavaScript's `$` does not match before a final newline; Python's does.
            "customer\n",
        ],
    )
    def test_names_that_need_quotes(self, name: str) -> None:
        assert needs_quoting(name)
