"""Small builders for hand-made models in unit tests (IDs follow the canonical patterns)."""

import json
from typing import Any

from schema_engine.document.parse import parse_document
from schema_engine.model.canonical import Model


class ModelBuilder:
    """Builds a canonical model dict; `build()` parses it like a request body."""

    def __init__(self, series: str = "Z") -> None:
        self._series = series
        self._n = 0
        self.tables: list[dict[str, Any]] = []
        self.fks: list[dict[str, Any]] = []

    def new_id(self, prefix: str, n: int | None = None) -> str:
        if n is None:
            self._n += 1
            n = self._n
        return f"{prefix}_01JD{self._series}{n:021d}"

    def column(self, name: str, data_type: str = "bigint", **fields: Any) -> dict[str, Any]:
        column: dict[str, Any] = {
            "dataType": data_type,
            "default": None,
            "id": self.new_id("col"),
            "identity": False,
            "length": None,
            "name": name,
            "nullable": True,
            "precision": None,
            "scale": None,
        }
        column.update(fields)
        return column

    def table(
        self,
        name: str,
        columns: list[dict[str, Any]] | None = None,
        *,
        pk: bool = True,
        table_id: str | None = None,
    ) -> dict[str, Any]:
        cols = (
            columns if columns is not None else [self.column("id", nullable=False, identity=True)]
        )
        table: dict[str, Any] = {
            "columns": cols,
            "id": table_id or self.new_id("tbl"),
            "indexes": [],
            "name": name,
            "primaryKey": None,
            "uniqueConstraints": [],
        }
        if pk and cols:
            table["primaryKey"] = {
                "columnIds": [cols[0]["id"]],
                "id": self.new_id("pk"),
                "name": None,
            }
        self.tables.append(table)
        return table

    def fk(
        self,
        child: dict[str, Any],
        child_columns: list[dict[str, Any]],
        parent: dict[str, Any],
        parent_columns: list[dict[str, Any]],
        *,
        fk_id: str | None = None,
        on_delete: str = "NO ACTION",
        on_update: str = "NO ACTION",
        name: str | None = None,
    ) -> dict[str, Any]:
        fk: dict[str, Any] = {
            "childColumnIds": [c["id"] for c in child_columns],
            "childTableId": child["id"],
            "id": fk_id or self.new_id("fk"),
            "name": name,
            "onDelete": on_delete,
            "onUpdate": on_update,
            "parentColumnIds": [c["id"] for c in parent_columns],
            "parentTableId": parent["id"],
        }
        self.fks.append(fk)
        return fk

    def document(self) -> dict[str, Any]:
        return {
            "dialect": "postgresql",
            "formatVersion": 1,
            "layout": {"tables": {}, "viewport": {"x": 0, "y": 0, "zoomPercent": 100}},
            "schema": {"foreignKeys": self.fks, "tables": self.tables},
        }

    def build(self) -> Model:
        return parse_document(json.dumps(self.document()).encode("utf-8"))
