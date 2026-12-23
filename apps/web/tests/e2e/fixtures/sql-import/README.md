Engine answers for the local SQL import e2e specs (feature 007), produced by the schema engine's
`import_sql` with a fixed ID factory from `packages/contracts/fixtures/sql-import/v1/unsupported/
mixed.sql`, `fixtures/sql/v1/valid/composite-fk.sql`, `fixtures/sql-import/v1/dialect/sql-server.sql`
(read with `dialect=postgresql`: no tables, `SF-I015`) and `fixtures/sql-import/v1/dialect/
sql-server-shop.sql` (feature 012: detected and read with the SQL Server rules, with `dialect`). The local e2e has no engine (its gateway
port is closed), so these stand in for `POST /api/v1/import-sql`; the `@stack` specs use the real
engine. Regenerate them when the engine's output for those scripts changes.

Feature 014: `shop-with-rows.result.json` is the answer for `samples/shop-test/shop-schema.sql`
followed by `shop-seed.sql` (8 tables, 200 rows in `inserts`), and `shop-seed.result.json` the
answer for `shop-seed.sql` alone (no tables, 200 rows), both with `dialect=auto`, a fixed time of
1766000000000 ms and a zero random start for the ID factory.
`mixed.result.json` was updated by hand for feature 014: its INSERT (line 32) is now a row in
`inserts` instead of a skipped item.
