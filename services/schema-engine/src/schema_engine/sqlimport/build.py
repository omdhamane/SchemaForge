"""AST → canonical model (FR-014 - FR-018, FR-032 - FR-035; research R4 - R8).

Two passes: tables and columns in script order first, then constraints, indexes and foreign keys
in script order, resolved against the complete set of tables, so `ALTER TABLE` and `CREATE INDEX`
may come before the table they refer to. Element IDs are created in script order (the generator
orders by ID), and a constraint or index name equal to its derived name is stored as `null`.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from schema_engine.model.canonical import Model
from schema_engine.sqlgen.render import canonical_default
from schema_engine.sqlimport.ids import IdFactory
from schema_engine.sqlimport.parser import (
    AlterTable,
    ColumnDef,
    Constraint,
    CreateIndex,
    CreateTable,
    Parsed,
    Ref,
)
from schema_engine.sqlimport.report import Code, Report, sql_excerpt
from schema_engine.sqlimport.types import map_type
from schema_engine.validation.datatypes import is_integer_type
from schema_engine.validation.defaults import default_form
from schema_engine.validation.naming import derive_names


@dataclass(slots=True)
class _Table:
    data: dict[str, Any]
    line: int
    columns: dict[str, dict[str, Any]] = field(default_factory=dict)


@dataclass(slots=True)
class _Pending:
    """A constraint or index, with its ID created where it appears in the script."""

    element_id: str
    table: Ref
    constraint: Constraint | None = None
    index: CreateIndex | None = None


class _Builder:
    def __init__(self, report: Report, ids: IdFactory, fold: bool = False) -> None:
        self.report = report
        self.ids = ids
        # SQL Server names match without regard to case (its default collation); feature 012.
        self.key: Callable[[str], str] = str.casefold if fold else str
        self.tables: dict[str, _Table] = {}
        self.order: list[_Table] = []
        self.pending: list[_Pending] = []
        self.foreign_keys: list[dict[str, Any]] = []
        self.written_names: dict[str, str] = {}

    # ---- pass 1 --------------------------------------------------------------------------------

    def create_table(self, statement: CreateTable) -> None:
        name = statement.name
        if self.key(name.name) in self.tables:
            first = self.tables[self.key(name.name)].line
            self.report.add(
                Code.DUPLICATE_TABLE,
                name.token.line,
                f"Table {name.name} is already defined on line {first}; this definition isn't "
                "imported.",
                column=name.token.column,
                element=f"table {name.name}",
            )
            return
        data: dict[str, Any] = {
            "id": self.ids.new_id("tbl"),
            "name": name.name,
            "columns": [],
            "primaryKey": None,
            "uniqueConstraints": [],
            "indexes": [],
        }
        table = _Table(data, name.token.line)
        self.tables[self.key(name.name)] = table
        self.order.append(table)
        for column in statement.columns:
            self.column(table, column)
        for column in statement.columns:
            for constraint in column.constraints:
                self.queue_constraint(name, constraint)
        for constraint in statement.constraints:
            self.queue_constraint(name, constraint)

    def column(self, table: _Table, column: ColumnDef) -> None:
        name = column.name
        element = f"column {table.data['name']}.{name.name}"
        if self.key(name.name) in table.columns:
            self.report.add(
                Code.DUPLICATE_NAME,
                name.token.line,
                f"Column {table.data['name']}.{name.name} is defined twice; the second isn't "
                "imported.",
                column=name.token.column,
                element=element,
            )
            return
        mapped = map_type(column.type)
        line, col = name.token.line, name.token.column
        if mapped.as_text:
            self.report.add(
                Code.TYPE_AS_TEXT,
                line,
                f"Column {table.data['name']}.{name.name} has type "
                f"`{sql_excerpt(column.type.raw)}`; imported as text.",
                column=col,
                element=element,
            )
        if mapped.dropped_modifier:
            self.report.add(
                Code.MODIFIER_DROPPED,
                line,
                f"Column {table.data['name']}.{name.name}: the modifiers of "
                f"`{sql_excerpt(column.type.raw)}` aren't kept; imported as "
                f"{mapped.data_type.value}.",
                column=col,
                element=element,
            )
        identity = mapped.serial or column.identity is not None
        if mapped.serial:
            self.report.add(
                Code.SERIAL_AS_IDENTITY,
                line,
                f"Column {table.data['name']}.{name.name} was `{column.type.raw}`; imported as "
                f"{mapped.data_type.value} with identity.",
                column=col,
                element=element,
            )
        if column.identity == "always":
            self.report.add(
                Code.ALWAYS_AS_BY_DEFAULT,
                line,
                f"Column {table.data['name']}.{name.name}: GENERATED ALWAYS imported as "
                "GENERATED BY DEFAULT.",
                column=col,
                element=element,
            )
        if column.identity_options:
            self.report.add(
                Code.IDENTITY_OPTIONS_DROPPED,
                line,
                f"Column {table.data['name']}.{name.name}: identity options "
                f"`{column.identity_options}` removed.",
                column=col,
                element=element,
            )
        if identity and not is_integer_type(mapped.data_type):
            identity = False
        default: str | None = None
        if column.default is not None:
            token = column.default_token or name.token
            if identity or not column.default_supported or default_form(column.default) is None:
                self.report.add(
                    Code.DEFAULT_DROPPED,
                    token.line,
                    f"Default `{sql_excerpt(column.default)}` of column "
                    f"{table.data['name']}.{name.name} isn't supported; removed.",
                    column=token.column,
                    element=element,
                )
            else:
                default = canonical_default(column.default)
        data = {
            "id": self.ids.new_id("col"),
            "name": name.name,
            "dataType": mapped.data_type.value,
            "length": mapped.length,
            "precision": mapped.precision,
            "scale": mapped.scale,
            # Identity and primary-key columns are NOT NULL in PostgreSQL.
            "nullable": not (column.not_null or identity),
            "default": default,
            "identity": identity,
        }
        table.columns[self.key(name.name)] = data
        table.data["columns"].append(data)

    def queue_constraint(self, table: Ref, constraint: Constraint) -> None:
        prefix = {"pk": "pk", "unique": "uq", "fk": "fk"}[constraint.kind]
        self.pending.append(_Pending(self.ids.new_id(prefix), table, constraint=constraint))

    def queue_alter(self, statement: AlterTable) -> None:
        for constraint in statement.constraints:
            self.queue_constraint(statement.table, constraint)

    def queue_index(self, statement: CreateIndex) -> None:
        self.pending.append(_Pending(self.ids.new_id("idx"), statement.table, index=statement))

    # ---- pass 2 --------------------------------------------------------------------------------

    def missing(self, ref: Ref, message: str, element: str | None) -> None:
        self.report.add(
            Code.MISSING_REFERENCE,
            ref.token.line,
            message,
            column=ref.token.column,
            element=element,
        )

    def resolve_columns(self, table: _Table, refs: list[Ref], element: str) -> list[str] | None:
        ids: list[str] = []
        for ref in refs:
            column = table.columns.get(self.key(ref.name))
            if column is None:
                self.missing(
                    ref,
                    f"{element[0].upper()}{element[1:]} refers to column {ref.name}, which table "
                    f"{table.data['name']} doesn't have; it isn't imported.",
                    element,
                )
                return None
            ids.append(column["id"])
        return ids

    def table_of(self, ref: Ref, element: str) -> _Table | None:
        table = self.tables.get(self.key(ref.name))
        if table is None:
            self.missing(
                ref,
                f"{element[0].upper()}{element[1:]} refers to table {ref.name}, which isn't in "
                "the script; it isn't imported.",
                element,
            )
        return table

    def attach(self, pending: _Pending) -> None:
        if pending.index is not None:
            index = pending.index
            element = f"index {index.name}" if index.name else f"index on {index.table.name}"
            table = self.table_of(index.table, element)
            if table is None:
                return
            columns = self.resolve_columns(table, index.columns, element)
            if columns is None:
                return
            if index.name is not None:
                self.written_names[pending.element_id] = index.name
            table.data["indexes"].append(
                {"id": pending.element_id, "name": None, "columnIds": columns,
                 "unique": index.unique}
            )  # fmt: skip
            return
        constraint = pending.constraint
        assert constraint is not None
        if constraint.kind == "fk":
            return  # after every primary key exists (pass 3)
        label = "primary key" if constraint.kind == "pk" else "unique constraint"
        element = (
            f"{label} {constraint.name}" if constraint.name else f"{label} of {pending.table.name}"
        )
        table = self.table_of(pending.table, element)
        if table is None:
            return
        columns = self.resolve_columns(table, constraint.columns, element)
        if columns is None:
            return
        if constraint.name is not None:
            self.written_names[pending.element_id] = constraint.name
        if constraint.kind == "pk":
            if table.data["primaryKey"] is not None:
                self.report.add(
                    Code.SECOND_PRIMARY_KEY,
                    constraint.token.line,
                    f"Table {table.data['name']} already has a primary key; this one isn't "
                    "imported.",
                    column=constraint.token.column,
                    element=element,
                )
                return
            table.data["primaryKey"] = {
                "id": pending.element_id,
                "name": None,
                "columnIds": columns,
            }
            for column in table.data["columns"]:
                if column["id"] in columns:
                    column["nullable"] = False
        else:
            table.data["uniqueConstraints"].append(
                {"id": pending.element_id, "name": None, "columnIds": columns}
            )

    def foreign_key(self, pending: _Pending) -> None:
        constraint = pending.constraint
        assert constraint is not None and constraint.ref_table is not None
        element = (
            f"foreign key {constraint.name}"
            if constraint.name
            else f"foreign key of {pending.table.name}"
        )
        child = self.table_of(pending.table, element)
        parent = self.table_of(constraint.ref_table, element)
        if child is None or parent is None:
            return
        child_ids = self.resolve_columns(child, constraint.columns, element)
        if child_ids is None:
            return
        if constraint.ref_columns is None:
            pk = parent.data["primaryKey"]
            if pk is None:
                self.missing(
                    constraint.ref_table,
                    f"{element[0].upper()}{element[1:]} refers to table {parent.data['name']}, "
                    "which has no primary key; it isn't imported.",
                    element,
                )
                return
            parent_ids: list[str] = list(pk["columnIds"])
        else:
            resolved = self.resolve_columns(parent, constraint.ref_columns, element)
            if resolved is None:
                return
            parent_ids = resolved
        if len(parent_ids) != len(child_ids):
            self.missing(
                constraint.ref_table,
                f"{element[0].upper()}{element[1:]} has {len(child_ids)} columns but refers to "
                f"{len(parent_ids)}; it isn't imported.",
                element,
            )
            return
        if constraint.name is not None:
            self.written_names[pending.element_id] = constraint.name
        self.foreign_keys.append(
            {
                "id": pending.element_id,
                "name": None,
                "childTableId": child.data["id"],
                "childColumnIds": child_ids,
                "parentTableId": parent.data["id"],
                "parentColumnIds": parent_ids,
                "onDelete": constraint.on_delete,
                "onUpdate": constraint.on_update,
            }
        )

    # ---- result --------------------------------------------------------------------------------

    def document(self) -> dict[str, Any]:
        return {
            "formatVersion": 1,
            "dialect": "postgresql",
            "schema": {"tables": [t.data for t in self.order], "foreignKeys": self.foreign_keys},
            "layout": {"tables": {}, "viewport": {"x": 0, "y": 0, "zoomPercent": 100}},
        }

    def apply_names(self, document: dict[str, Any]) -> None:
        """Keep written names only where they differ from the derived name (FR-017).

        Starts with every name derived; a written name that its element wouldn't get by
        derivation is set explicitly, which can change other derived names (explicit names are
        reserved first), so this repeats until nothing changes. Each round only adds explicit
        names, so it ends.
        """
        elements: dict[str, dict[str, Any]] = {}
        for table in document["schema"]["tables"]:
            if table["primaryKey"] is not None:
                elements[table["primaryKey"]["id"]] = table["primaryKey"]
            for uq in table["uniqueConstraints"]:
                elements[uq["id"]] = uq
            for idx in table["indexes"]:
                elements[idx["id"]] = idx
        for fk in document["schema"]["foreignKeys"]:
            elements[fk["id"]] = fk
        while True:
            derived = derive_names(Model.model_validate(document))
            changed = False
            for element_id, written in self.written_names.items():
                element = elements.get(element_id)
                if element is None or element["name"] is not None:
                    continue
                if derived.get(element_id) != written:
                    element["name"] = written
                    changed = True
            if not changed:
                return


def build(
    parsed: list[Parsed], report: Report, ids: IdFactory, *, fold: bool = False
) -> dict[str, Any]:
    """`fold`: match table and column names without regard to case (SQL Server)."""
    builder = _Builder(report, ids, fold)
    for statement in parsed:
        if isinstance(statement, CreateTable):
            builder.create_table(statement)
        elif isinstance(statement, AlterTable):
            builder.queue_alter(statement)
        elif isinstance(statement, CreateIndex):
            builder.queue_index(statement)
    for pending in builder.pending:
        builder.attach(pending)
    for pending in builder.pending:
        if pending.constraint is not None and pending.constraint.kind == "fk":
            builder.foreign_key(pending)
    document = builder.document()
    builder.apply_names(document)
    return document


def summary(document: dict[str, Any], statements: int, report: Report) -> dict[str, int]:
    tables = document["schema"]["tables"]
    items = report.items()
    return {
        "tables": len(tables),
        "columns": sum(len(t["columns"]) for t in tables),
        "primaryKeys": sum(1 for t in tables if t["primaryKey"] is not None),
        "uniqueConstraints": sum(len(t["uniqueConstraints"]) for t in tables),
        "indexes": sum(len(t["indexes"]) for t in tables),
        "relationships": len(document["schema"]["foreignKeys"]),
        "statements": statements,
        "skipped": sum(1 for i in items if i.severity == "skipped"),
        "changed": sum(1 for i in items if i.severity == "changed"),
        "errors": sum(1 for i in items if i.severity == "error"),
    }
