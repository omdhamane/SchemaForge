Engine answers for the local SQL import e2e specs (feature 007), produced by the schema engine's
`import_sql` with a fixed ID factory from `packages/contracts/fixtures/sql-import/v1/unsupported/
mixed.sql`, `fixtures/sql/v1/valid/composite-fk.sql` and `fixtures/sql-import/v1/dialect/sql-server.sql`
(a SQL Server script: no tables, `SF-I015`). The local e2e has no engine (its gateway
port is closed), so these stand in for `POST /api/v1/import-sql`; the `@stack` specs use the real
engine. Regenerate them when the engine's output for those scripts changes.
