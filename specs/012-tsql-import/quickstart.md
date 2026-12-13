# Quickstart: T-SQL import

1. `cd services/schema-engine; uv run pytest tests/unit/sqlimport tests/parity/test_import_fixtures.py`
2. `pnpm --filter web test -- sqlImport`
3. `pnpm --filter web exec playwright test tests/e2e/ui-sql-import.spec.ts`
4. In the app: File → Import SQL…, paste `packages/contracts/fixtures/sql-import/v1/dialect/sql-server-shop.sql`,
   leave "Detect automatically", Read script: "Read as SQL Server (T-SQL)", 5 tables, the report
   lists `USE`, `SET`, the view, procedure, trigger and `CHECK CONSTRAINT` lines; Import.
