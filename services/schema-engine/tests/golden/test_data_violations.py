"""Feature 010 (T021, SC-002): PostgreSQL agrees with the data checks.

For each violating data fixture, the script the engine would write if it didn't refuse (DDL plus
INSERTs) is committed in `fixtures/sql/data-violations/v1/<name>.sql` with the SQLSTATE that
PostgreSQL raises for its first violation (`<name>.expected.json`). This test keeps the scripts
equal to the engine's output; `infra/sql/verify-goldens.mjs` applies them to PostgreSQL 17 in CI
and checks the SQLSTATE. SF-V107 (a cycle can't be ordered) and SF-V108 (unknown columns can't be
written) have no script.
"""

import json
from pathlib import Path

import pytest

from schema_engine.document.parse import parse_document
from schema_engine.sqlgen.plan import build_plan
from schema_engine.sqlgen.render import render
from schema_engine.validation.engine import validate
from tests.conftest import CONTRACTS, FX

VIOLATIONS = CONTRACTS / "fixtures" / "sql" / "data-violations" / "v1"

# Fixture → SQLSTATE of the first violating INSERT.
EXPECTED = {
    "data-v100-not-null": "23502",  # not_null_violation
    "data-v101-invalid": "22P02",  # invalid_text_representation ('12.5' as integer)
    "data-v102-too-long": "22001",  # string_data_right_truncation
    "data-v103-precision": "22003",  # numeric_value_out_of_range
    "data-v104-duplicate-pk": "23505",  # unique_violation
    "data-v105-duplicate-unique": "23505",
    "data-v106-missing-parent": "23503",  # foreign_key_violation
    "data-equality": "23505",  # numeric 1.0 = 1 under a unique constraint
}


def _script(name: str) -> str:
    model = parse_document((FX / "semantic" / f"{name}.json").read_bytes())
    assert all(issue.code >= "SF-V100" for issue in validate(model))  # data issues only
    return render(model, build_plan(model))


@pytest.mark.parametrize("name", sorted(EXPECTED))
def test_violation_script_equals_the_engine_output(name: str) -> None:
    path = VIOLATIONS / f"{name}.sql"
    script = _script(name)
    if not path.is_file() or path.read_text(encoding="utf-8") != script:
        path.with_suffix(".sql.actual").write_text(script, encoding="utf-8", newline="\n")
        pytest.fail(f"{path.name} differs from the engine's output (see .sql.actual)")
    expected = json.loads((VIOLATIONS / f"{name}.expected.json").read_text(encoding="utf-8"))
    assert expected == {"sqlState": EXPECTED[name]}


def test_there_is_no_violation_script_without_a_fixture() -> None:
    names = {p.name.removesuffix(".sql") for p in Path(VIOLATIONS).glob("*.sql")}
    assert names == set(EXPECTED)
