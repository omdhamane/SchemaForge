"""Feature 010 (T006, T019, SC-005): the value grammar and equality (data-checks.md §1, §2) and the
INSERT statements (sql-inserts.md)."""

import json
from typing import Any

import pytest

from schema_engine.document.parse import parse_document
from schema_engine.model.canonical import Column
from schema_engine.sqlgen.data import literal
from schema_engine.sqlgen.generate import generate_sql
from schema_engine.validation.engine import validate
from schema_engine.validation.values import check, key


def col(data_type: str, **extra: Any) -> Column:
    base: dict[str, Any] = {
        "id": "col_01JDA000000000000000000001",
        "name": "c",
        "dataType": data_type,
        "length": None,
        "precision": None,
        "scale": None,
        "nullable": True,
        "default": None,
        "identity": False,
    }
    return Column.model_validate(base | extra)


@pytest.mark.parametrize(
    ("data_type", "extra", "value", "expected"),
    [
        ("smallint", {}, "32767", None),
        ("smallint", {}, "32768", "SF-V101"),
        ("bigint", {}, "-9223372036854775808", None),
        ("bigint", {}, "9223372036854775808", "SF-V101"),
        ("integer", {}, " 1", "SF-V101"),
        ("numeric", {}, "1e3", "SF-V101"),
        ("numeric", {"precision": 3, "scale": 1}, "99.9", None),
        ("numeric", {"precision": 3, "scale": 1}, "100", "SF-V103"),
        ("numeric", {"precision": 3, "scale": 1}, "-.50", None),
        ("real", {}, "3.5e38", "SF-V101"),
        ("real", {}, "1e-40", "SF-V101"),
        ("double precision", {}, "1e308", None),
        ("double precision", {}, "1e309", "SF-V101"),
        ("double precision", {}, "-infinity", None),
        ("boolean", {}, "FALSE", None),
        ("boolean", {}, "yes", "SF-V101"),
        ("char", {}, "ab", "SF-V102"),
        ("varchar", {}, "x" * 10_000, None),
        ("text", {}, "a\x00b", "SF-V101"),
        ("date", {}, "2023-02-29", "SF-V101"),
        ("date", {}, "0000-01-01", "SF-V101"),
        ("time", {}, "24:00", None),
        ("time", {}, "24:00:01", "SF-V101"),
        ("timestamp", {}, "2026-12-08T10:00:00.123456", None),
        ("timestamptz", {}, "2026-12-08 10:00", "SF-V101"),
        ("timestamptz", {}, "2026-12-08 10:00+05:30", None),
        ("interval", {}, "P", "SF-V101"),
        ("interval", {}, "PT", "SF-V101"),
        ("interval", {}, "P2W", None),
        ("uuid", {}, "0B7E2B0A-58A4-4D1C-9A5E-2F0C7F1D3A11", None),
        ("json", {}, "NaN", "SF-V101"),
        ("json", {}, '{"a": 1', "SF-V101"),
        ("jsonb", {}, '"\\u0000"', "SF-V101"),
        ("bytea", {}, "\\xabc", "SF-V101"),
    ],
)
def test_value_grammar(
    data_type: str, extra: dict[str, Any], value: str, expected: str | None
) -> None:
    assert check(col(data_type, **extra), value) == expected


@pytest.mark.parametrize(
    ("data_type", "a", "b"),
    [
        ("numeric", "1.50", "+1.5"),
        ("numeric", "-0.0", "0"),
        ("double precision", "-0", "0"),
        ("char", "ab ", "ab"),
        ("timestamp", "2026-12-08 24:00", "2026-12-09T00:00:00"),
        ("timestamptz", "2026-12-08 00:30+01", "2026-12-07T23:30:00Z"),
        ("interval", "P1D", "PT24H"),
    ],
)
def test_equal_keys(data_type: str, a: str, b: str) -> None:
    column = col(data_type)
    assert key(column, a) == key(column, b)


def test_text_keys_are_exact() -> None:
    assert key(col("text"), "a") != key(col("text"), "A")


@pytest.mark.parametrize(
    ("value", "sql"),
    [
        (None, "NULL"),
        ("", "''"),
        ("O'Brien", "'O''Brien'"),
        ("'); DROP TABLE t; --", "'''); DROP TABLE t; --'"),
        ("back\\slash", "'back\\slash'"),
    ],
)
def test_literal(value: str | None, sql: str) -> None:
    assert literal(value) == sql


def _model(rows: list[dict[str, Any]], *, self_fk: bool = False) -> dict[str, Any]:
    t, c_id, c_parent = (
        "tbl_01JDA000000000000000000001",
        "col_01JDA000000000000000000001",
        "col_01JDA000000000000000000002",
    )
    columns = [
        {
            "id": c_id,
            "name": "id",
            "dataType": "integer",
            "length": None,
            "precision": None,
            "scale": None,
            "nullable": False,
            "default": None,
            "identity": True,
        },
        {
            "id": c_parent,
            "name": "parent_id",
            "dataType": "integer",
            "length": None,
            "precision": None,
            "scale": None,
            "nullable": True,
            "default": None,
            "identity": False,
        },
    ]
    fks = (
        [
            {
                "id": "fk_01JDA000000000000000000001",
                "name": None,
                "childTableId": t,
                "childColumnIds": [c_parent],
                "parentTableId": t,
                "parentColumnIds": [c_id],
                "onDelete": "NO ACTION",
                "onUpdate": "NO ACTION",
            }
        ]
        if self_fk
        else []
    )
    return {
        "formatVersion": 1,
        "dialect": "postgresql",
        "schema": {
            "tables": [
                {
                    "id": t,
                    "name": "node",
                    "columns": columns,
                    "uniqueConstraints": [],
                    "indexes": [],
                    "primaryKey": {
                        "id": "pk_01JDA000000000000000000001",
                        "name": None,
                        "columnIds": [c_id],
                    },
                }
            ],
            "foreignKeys": fks,
        },
        "layout": {"tables": {}, "viewport": {"x": 0, "y": 0, "zoomPercent": 100}},
        "data": {"tables": {t: {"rows": rows}}},
    }


def _row(n: int, **values: str | None) -> dict[str, Any]:
    ids = {"id": "col_01JDA000000000000000000001", "parent_id": "col_01JDA000000000000000000002"}
    return {"id": f"row_01JDA{n:021d}", "values": {ids[k]: v for k, v in values.items()}}


def _inserts(document: dict[str, Any]) -> list[str]:
    sql = generate_sql(parse_document(json.dumps(document).encode()))
    return [line for line in sql.splitlines() if line.startswith(("INSERT", "-- Row"))]


def test_a_row_with_nothing_set_is_default_values() -> None:
    assert _inserts(_model([_row(1)])) == [
        "-- Row row_01JDA000000000000000000001",
        "INSERT INTO node DEFAULT VALUES;",
    ]


def test_child_rows_come_after_their_parent_row_even_when_listed_first() -> None:
    lines = _inserts(
        _model(
            [_row(1, id="3", parent_id="2"), _row(2, id="2", parent_id="1"), _row(3, id="1")],
            self_fk=True,
        )
    )
    assert [line for line in lines if line.startswith("--")] == [
        "-- Row row_01JDA000000000000000000003",
        "-- Row row_01JDA000000000000000000002",
        "-- Row row_01JDA000000000000000000001",
    ]


def test_a_row_referencing_itself_is_fine() -> None:
    document = _model([_row(1, id="1", parent_id="1")], self_fk=True)
    assert validate(parse_document(json.dumps(document).encode())) == []
    assert _inserts(document)[1] == "INSERT INTO node (id, parent_id) VALUES ('1', '1');"


def test_a_model_without_rows_has_no_inserts() -> None:
    document = _model([_row(1)])
    del document["data"]
    assert _inserts(document) == []
