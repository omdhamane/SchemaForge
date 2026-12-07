# Contract: INSERT statements in Generate SQL

Appended by `schema_engine.sqlgen` after the DDL (tables, indexes, deferred foreign keys) and
before `COMMIT;`, only when the model has rows. A model without rows generates byte-identical SQL
to before (all existing goldens unchanged).

```sql
-- Row row_01JDA000000000000000000001
INSERT INTO "customer" ("id", "name") VALUES ('1', 'O''Brien');

-- Row row_01JDA000000000000000000011
INSERT INTO "order" ("id", "customer_id", "note") VALUES ('10', '1', NULL);

-- Row row_01JDA000000000000000000012
INSERT INTO "order" DEFAULT VALUES;
```

- **One statement per row**, separated by one blank line like the DDL.
- **Comment**: `-- Row <row ID>`. Row IDs are generated and pattern-checked (`row_` + ULID), so no
  user text is ever written in a comment, and the comment doesn't depend on the order of tables in
  the model (the output stays identical when tables are reordered). The editor maps a sandbox
  error's script line to the nearest preceding comment and from the ID to the table and row.
- **Columns**: those set in the row (value or NULL), in the table's column order, quoted with the
  engine's identifier quoting. None set: `DEFAULT VALUES`.
- **Values**: NULL as `NULL`; every other value as a string literal `'…'` with each `'` doubled.
  The script sets `standard_conforming_strings = on`, so backslashes are literal. PostgreSQL casts
  the literal to the column type. Validation guarantees no U+0000.
- **Order**: rows form a dependency graph (a child row depends on the parent row its foreign-key
  values match). Rows are emitted by a stable topological sort: among ready rows, the one whose
  table comes first in the DDL's table order, then by row number. A self-reference to the same
  row is no dependency. Cycles are refused by `SF-V107` before generation.
- **Refusal**: any data check error refuses generation (`MODEL_INVALID` with the issues).
