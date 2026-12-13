# Quickstart: faster data entry

```powershell
pnpm --filter web test
pnpm --filter web exec playwright test tests/e2e/ui-data-csv.spec.ts tests/e2e/ui-data-generate.spec.ts
```

By hand: open a table's data grid → Import CSV…, choose a `;`-separated file with a header, check
the mapping and the preview's problems, Import. Then Generate sample rows…, set 10 rows per table,
seed 1, Generate; Ctrl+Z undoes it; generating again with seed 1 gives the same rows.
