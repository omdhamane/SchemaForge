# SQL import fixtures (feature 007)

Each `<name>.sql` is an input script; `<name>.expected.json` holds what the schema engine's
`POST /api/v1/import-sql` must return for it, apart from element IDs:

- `summary`: the counts (`specs/007-sql-import/data-model.md` §3);
- `report`: every item, in order: `code`, `severity`, `line`, `column` (when the engine gives one)
  and `element`; messages are not compared (they are for people and may be reworded);
- `tables`: optional; table name → column names, in order, for the tables the import creates.

A `<name>.model.json` (feature 012), when present, is the complete model document the import must
return, with element IDs replaced by `<prefix>_<n>` in order of first appearance (`tbl_1`,
`col_1`, …). Fixtures are read with the default dialect (`auto`): `dialect/sql-server.sql` and
`dialect/sql-server-shop.sql` (a realistic SQL Server Management Studio script) are read with the
SQL Server rules.

The engine's tests read these files directly (`services/schema-engine/tests/parity/
test_import_fixtures.py`); they are never copied. The golden SQL scripts in
`fixtures/sql/v1/valid/` are the round-trip fixtures (FR-040, FR-041) and have no sidecar: their
expected model is the matching `fixtures/canonical-schema/v1/valid/<name>.json`.
