# Tasks: 017 Data grid UX + schema-named downloads

## Phase 1 — Download names (US4)
- [x] T001 `sanitizeSchemaName` + `schemaFileName` in `apps/web/src/domain/export/fileName.ts`; images use it
- [x] T002 SQL export name from the schema source (`app/sqlExport/*`, `SqlExportDialog.tsx`, App.tsx)
- [x] T003 Schema file: `DEFAULT_FILE_NAME` → `schema.schemaforge.json`; server Save to file via helper
- [x] T004 OpenAPI download name via `fileName` dep (`tryApiStore.ts`, App.tsx)
- [x] T005 Unit tests for names; update existing tests expecting `untitled` / old OpenAPI name

## Phase 2 — Grid selection + undo (US1, US2)
- [x] T006 Selection state in `app/data/store.ts` (+ unit tests)
- [x] T007 Checkbox column, header select-all (mixed), click/Shift/Ctrl in `DataGridDialog.tsx`
- [x] T008 Selection bar, Delete selected with confirm (count), Clear; Space / Ctrl+A / Delete keys
- [x] T009 Undo/Redo buttons + Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y in the dialog

## Phase 3 — Toolbar + CSV (US3, FR-008)
- [x] T010 Toolbar layout with icons, More menu, primary sandbox button, zebra rows, sticky header
- [x] T011 `rowsToCsv` in `domain/data/csvExport.ts` (+ unit test) and Export CSV menu item

## Phase 4 — Verify
- [x] T012 E2E in `ui-data-grid.spec.ts` (select range, confirm delete, undo); fix affected specs
- [x] T013 format, lint, typecheck, web unit tests, affected e2e
