"""T034 (feature 007; FR-040, FR-041, SC-001): every golden SQL script imports back to its model
(except element IDs and layout) with an empty report, and generating SQL from the imported model
gives the golden script byte for byte. Also the 100-table perf model's generated script.

Element order is compared the way the script fixes it: tables by name, unique constraints and
indexes in ascending ID order of the fixture (the generator's order), foreign keys by their
columns. Defaults are compared in their canonical spelling, and an identity column's default is
ignored, because the generator writes neither differently (feature 003 FR-018, FR-019).

Feature 010: a script with rows ends with INSERT statements. Feature 014: SQL import reads them
as rows (`inserts`), with an empty report; every fixture row comes back with the same values. The
schema round-trips, and regenerating from the schema alone gives the golden script without rows.
"""

from pathlib import Path
from typing import Any

import pytest

from schema_engine.document.parse import parse_document
from schema_engine.model.canonical import Model
from schema_engine.sqlgen.plan import build_plan
from schema_engine.sqlgen.render import canonical_default, render
from schema_engine.sqlimport import import_sql
from tests.conftest import CONTRACTS, FX

GOLDEN = CONTRACTS / "fixtures" / "sql" / "v1" / "valid"
SCRIPTS = sorted(GOLDEN.glob("*.sql"))
PERF = FX / "perf" / "large-100t-1000c.json"


def _by_code_units(element: dict[str, Any]) -> bytes:
    return str(element["id"]).encode("utf-16-be")


def normalized(model: Model) -> dict[str, Any]:
    """The model without IDs or layout, in the order SQL fixes, names resolved."""
    data = model.model_dump(by_alias=True)
    tables = data["schema"]["tables"]
    column_name = {c["id"]: c["name"] for t in tables for c in t["columns"]}
    table_name = {t["id"]: t["name"] for t in tables}

    def cols(ids: list[str]) -> list[str]:
        return [column_name[i] for i in ids]

    out_tables = {}
    for table in tables:
        out_tables[table["name"]] = {
            "columns": [
                {
                    "name": c["name"],
                    "dataType": c["dataType"],
                    "length": c["length"],
                    "precision": c["precision"],
                    "scale": c["scale"],
                    "nullable": c["nullable"],
                    "identity": c["identity"],
                    "default": None
                    if c["identity"] or c["default"] is None
                    else canonical_default(c["default"]),
                }
                for c in table["columns"]
            ],
            "primaryKey": None
            if table["primaryKey"] is None
            else {
                "name": table["primaryKey"]["name"],
                "columns": cols(table["primaryKey"]["columnIds"]),
            },
            "unique": [
                {"name": u["name"], "columns": cols(u["columnIds"])}
                for u in sorted(table["uniqueConstraints"], key=_by_code_units)
            ],
            "indexes": [
                {"name": i["name"], "columns": cols(i["columnIds"]), "unique": i["unique"]}
                for i in sorted(table["indexes"], key=_by_code_units)
            ],
        }
    fks = sorted(
        (
            {
                "name": fk["name"],
                "child": table_name[fk["childTableId"]],
                "childColumns": cols(fk["childColumnIds"]),
                "parent": table_name[fk["parentTableId"]],
                "parentColumns": cols(fk["parentColumnIds"]),
                "onDelete": fk["onDelete"],
                "onUpdate": fk["onUpdate"],
            }
            for fk in data["schema"]["foreignKeys"]
        ),
        key=lambda fk: (fk["child"], fk["childColumns"], fk["parent"]),
    )
    return {"tables": out_tables, "foreignKeys": fks}


def _import(script: str) -> tuple[Model, list[dict[str, Any]]]:
    result = import_sql(script.encode())
    assert result.report == []
    return Model.model_validate(result.document), result.inserts


def _fixture_rows(model: Model) -> dict[str, list[list[tuple[str, str | None]]]]:
    """Table name → each row as sorted (column name, value) pairs, in row order."""
    if model.data is None:
        return {}
    tables = {t.id: t for t in model.schema_.tables}
    out: dict[str, list[list[tuple[str, str | None]]]] = {}
    for table_id, data in model.data.tables.items():
        names = {c.id: c.name for c in tables[table_id].columns}
        out[tables[table_id].name] = [
            sorted((names[k], v) for k, v in row.values.items()) for row in data.rows
        ]
    return out


def _insert_rows(inserts: list[dict[str, Any]]) -> dict[str, list[list[tuple[str, str | None]]]]:
    out: dict[str, list[list[tuple[str, str | None]]]] = {}
    for insert in inserts:
        for row in insert["rows"]:
            pairs = [
                (name, value)
                for name, value in zip(insert["columns"], row["values"], strict=True)
                if not isinstance(value, dict)
            ]
            out.setdefault(insert["table"], []).append(sorted(pairs))
    return out


@pytest.mark.parametrize("script", SCRIPTS, ids=lambda p: p.stem)
def test_golden_script_round_trips(script: Path) -> None:
    text = script.read_text(encoding="utf-8")
    fixture = parse_document((FX / "valid" / f"{script.stem}.json").read_bytes())
    imported, inserts = _import(text)
    assert _insert_rows(inserts) == _fixture_rows(fixture)
    assert normalized(imported) == normalized(fixture)
    schema_only = fixture.model_copy(update={"data": None})
    assert render(imported, build_plan(imported)) == render(schema_only, build_plan(schema_only))
    if fixture.data is None:
        assert render(imported, build_plan(imported)) == text


def test_perf_model_round_trips() -> None:
    fixture = parse_document(PERF.read_bytes())
    script = render(fixture, build_plan(fixture))
    imported, _ = _import(script)
    assert normalized(imported) == normalized(fixture)
    assert render(imported, build_plan(imported)) == script


def test_every_golden_script_is_covered() -> None:
    assert len(SCRIPTS) == 16
