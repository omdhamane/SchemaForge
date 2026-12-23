# Tasks: Import SQL reads INSERT rows

## Phase 1: Setup

- [X] T001 Set `.specify/feature.json` to `specs/014-import-inserts`; spec, checklist, plan, tasks.

## Phase 2: Foundational (engine and contract)

- [X] T002 Add `services/schema-engine/src/schema_engine/sqlimport/inserts.py` (read_insert, literal values, InsertSkipped, RowCap, SF-I016) and call it from `parser.py` and `tsql.py`.
- [X] T003 Return `inserts` and `summary.rows` from `import_sql` and the `/import-sql` route.
- [X] T004 Add `ImportInsert`, `ImportInsertRow`, `inserts` and `summary.rows` to `packages/contracts/openapi/schema-engine.v1.yaml`; regenerate; update contract tests.
- [X] T005 [P] Engine tests `tests/unit/sqlimport/test_inserts.py` (literals, dialects, skipped forms, cap, shop sample); update the T-SQL skipped-statements test and the golden round trip (rows read back exactly).

## Phase 3: US1 + US2 (P1) – rows with the imported model, reported rows

- [X] T006 [US1] `apps/web/src/app/sqlImport/requestImport.ts`: accept `inserts` and `summary.rows`.
- [X] T007 [US1] `apps/web/src/app/sqlImport/rows.ts`: placeRows (matching, values, cap, SF-I017, data checks → SF-I018 with lines, counts).
- [X] T008 [US1] Store: place rows after reading; review counts; announcement with rows.
- [X] T009 [US1] Review UI: Rows list per table in `ImportSqlDialog.tsx`.
- [X] T010 [P] [US1] Vitest `apps/web/tests/unit/app/sqlImport/rows.test.ts`.

## Phase 4: US3 (P2) – add rows to the open schema

- [X] T011 [US3] Store rows mode (`openSchema`, `addRows`), confirm label "Add rows"; `data.importSqlRows` command; wiring in `App.tsx`.

## Phase 5: US4, US5

- [X] T012 [US4] Covered by T002/T005 (skipped forms) and the review listing.
- [X] T013 [US5] SQL Server: `N'…'`, brackets, GO in T005; bit 1/0 → boolean in T007.

## Phase 6: Polish

- [X] T014 Fixtures `samples/shop-test/shop-schema.sql`, `shop-seed.sql` (header comment updated).
- [X] T015 E2E `apps/web/tests/e2e/ui-sql-import-rows.spec.ts` (stubbed engine): counts, reported rows, add rows to the open schema, axe.
- [X] T016 Run format, lint, typecheck, web unit tests, engine pytest, the import e2e specs.

## As built

- Engine: `sqlimport/inserts.py`; both parsers call `read_insert`; `ImportResult.inserts`,
  `summary.rows`, SF-I016 (row cap). Contract 1.3.0 gains `ImportInsert`, `ImportInsertRow`,
  `inserts` and `summary.rows`; the report code pattern allows SF-I016; web client regenerated.
- Web: `app/sqlImport/rows.ts` (`placeRows`), `data.importSqlRows` command, store `mode`
  ("new" / "rows"), `rowCounts`, `rowTotal`, `problems`; review "Rows (n)" list, "Add rows";
  report group "Imported with problems" (severity `flagged`, web only).
- Fixtures: `samples/shop-test` (headers updated), e2e engine answers `shop-with-rows.result.json`
  and `shop-seed.result.json`; the editor's unit test places all 200 rows with no report items.
- Tests: engine `test_inserts.py`; web `rows.test.ts`, request and dialog tests; e2e
  `ui-sql-import-rows.spec.ts` (stubbed engine, axe).
