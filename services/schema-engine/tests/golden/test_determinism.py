"""Determinism (T041; SC-002, Constitution V.3).

The same model always yields the same bytes, also when arrays whose order carries no meaning
(tables, foreign keys, unique constraints, indexes) are shuffled: tables are ordered by
dependencies, then names and IDs. Columns keep their order, which is part of the model.
"""

import json
import random
from typing import Any

import pytest

from schema_engine.document.parse import parse_document
from schema_engine.sqlgen.generate import generate_sql
from tests.conftest import FX, fixture_files

VALID = fixture_files("valid")


@pytest.mark.parametrize("name", VALID)
def test_one_hundred_runs_give_one_output(name: str) -> None:
    body = (FX / "valid" / name).read_bytes()
    outputs = {generate_sql(parse_document(body)) for _ in range(100)}
    assert len(outputs) == 1


@pytest.mark.parametrize("name", VALID)
def test_shuffled_unordered_arrays_give_the_same_bytes(name: str) -> None:
    data: dict[str, Any] = json.loads((FX / "valid" / name).read_text(encoding="utf-8"))
    expected = generate_sql(parse_document(json.dumps(data).encode()))
    rng = random.Random(f"determinism:{name}")  # reproducible shuffles, not security
    for _ in range(20):
        shuffled = json.loads(json.dumps(data))
        rng.shuffle(shuffled["schema"]["foreignKeys"])
        rng.shuffle(shuffled["schema"]["tables"])  # table order must not matter either
        for table in shuffled["schema"]["tables"]:
            rng.shuffle(table["uniqueConstraints"])
            rng.shuffle(table["indexes"])
        assert generate_sql(parse_document(json.dumps(shuffled).encode())) == expected
