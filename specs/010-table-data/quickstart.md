# Quickstart: table data editor

```powershell
pnpm --filter web test
uv run --directory services/schema-engine pytest -q
pnpm --filter web exec playwright test tests/e2e/ui-data-grid.spec.ts tests/e2e/ui-data-checks.spec.ts
```

By hand: add a table with `id integer` (PK) and `name varchar(5)`, open the table menu →
Edit data…, add rows, paste `1\tAnn\n2\tBob` from a spreadsheet, type `toolong` in a name (marked
SF-V102), duplicate an id (SF-V104), then Generate SQL: one INSERT per row after the DDL.

On the stack (`docker compose up -d --wait`), signed in: Check data in sandbox lists the stored
rows (`pnpm --filter web e2e:container -- ui-data-sandbox`).
