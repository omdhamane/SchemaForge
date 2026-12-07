# Tasks: Table data editor

**Input**: spec.md, plan.md, research.md, data-model.md, contracts/ (data-checks, sql-inserts,
data-grid, sandbox-rows), ADR-0016

**Tests**: required (Constitution V.1, V.3 – V.6); check and generation tests come first.

## Phase 1: Setup

- [X] T001 ADR-0016 in `docs/adr/0016-sandbox-runs-generated-inserts.md`; README index of ADRs if
  there is one.

## Phase 2: Foundational (contracts; blocks every story)

- [X] T002 Canonical schema: optional `data` (`TableData`, `Row`, `RowId` `^row_[ULID]$`,
  `CellValue` string ≤ 10,000 or null; ≤ 1,000 rows) in
  `packages/contracts/canonical-schema/v1/canonical-schema.v1.json`; regenerate TS and Python
  models (`pnpm --filter contracts generate`).
- [X] T003 OpenAPI `schema-engine.v1.yaml` Issue: `targetKind` + `row`, optional `columnId`
  (1.3.0); regenerate clients.
- [X] T004 Shared fixtures: `fixtures/canonical-schema/v1/valid/data-basic.json` (rows in three
  tables with FKs, NULL, not set, hostile text) and `semantic/data-v100.json` … `data-v108.json`
  plus equality cases (`data-equality.json`) with `.expected.json` (`code`, `targetId`,
  `columnId`).
- [X] T005 Parity runners compare `{ code, targetId, columnId }`:
  `apps/web/tests/contract/semantic-fixtures.test.ts`,
  `services/schema-engine/tests/parity/test_semantic_fixtures.py`; the catalogue
  `specs/001-visual-schema-editor/contracts/validation-rules.md` lists SF-V100 – SF-V108.

## Phase 3: US2 checks (P1) — before the grid, they define correctness

- [X] T006 [P] [US2] Engine `validation/values.py` (grammar §1, equality §2) test-first in
  `tests/unit/test_data_values.py`.
- [X] T007 [US2] Engine `validation/rules/data.py` SF-V100 – SF-V108, registered; Issue gains
  `column_id`, target kind `row`; API serializes `columnId`.
- [X] T008 [P] [US2] Editor `domain/data/values.ts` (same grammar and equality) test-first in
  `tests/unit/domain/data/values.test.ts`.
- [X] T009 [US2] Editor `domain/validation/rules/data.ts`, registered; `Issue.columnId`,
  `TargetKind` `row`; every `targetKind` switch handles `row` (focus, names, target paths).
- [X] T010 [US2] Perf unit test: 1,000 × 20 checked in < 100 ms (SC-004).

## Phase 4: US1 grid (P1)

- [X] T011 [US1] Commands in `domain/commands/dataCommands.ts`: `data.addRow`, `data.setCell`
  (value | null | unset), `data.deleteRows`, `data.paste`; 1,000-row limit; serialization writes
  `data` only with rows, in model order; table/column delete remove data (FR-003). Unit tests.
- [X] T012 [US1] Grid store + `components/data/DataGridDialog.tsx` per data-grid.md (§1 – §3,
  §5); commands `data.edit` (table menu, Properties, palette) in `app/registerDataCommands.ts`.
- [X] T013 [US1] Component tests: render, edit types, NULL/default, keyboard, undo.
- [X] T014 [US1] E2E `apps/web/tests/e2e/ui-data-grid.spec.ts`: US1 AS1 – AS6, keyboard only,
  axe, CSP listener, save/reopen.

## Phase 5: US2 in the grid

- [X] T015 [US2] Cells with issues: `aria-invalid`, border, description; problems list with
  "go to cell"; Valid badge lists data issues and focuses the cell.
- [X] T016 [US2] E2E `ui-data-checks.spec.ts`: US2 AS1 – AS5 on the fixtures' cases.

## Phase 6: US3 paste (P2)

- [X] T017 [P] [US3] `domain/data/tsv.ts` parser (Excel quoting) test-first.
- [X] T018 [US3] Paste handler and messages; e2e in `ui-data-grid.spec.ts` (US3 AS1 – AS4).

## Phase 7: US4 INSERTs (P2)

- [X] T019 [US4] Engine `sqlgen/data.py` (order, literals, comments) test-first; `render` appends
  it; refusal on data errors (existing path).
- [X] T020 [US4] Golden `fixtures/sql/v1/valid/data-basic.sql`; hostile-value test (SC-005);
  existing goldens unchanged.
- [X] T021 [US4] SC-002: violating scripts `fixtures/sql/v1/data-violations/*.sql` (generated
  bypassing the refusal, checked against the engine by a test) with expected SQLSTATEs, applied
  by `infra/sql/verify-goldens.mjs`.
- [X] T022 [US4] SQL import round trip ignores `data` and INSERTs (feature 007 tests).

## Phase 8: US5 sandbox (P3)

- [X] T023 [US5] Contracts: `run-result.json` and `sandbox.v1.yaml` `rows` (1.1.0); regenerate.
- [X] T024 [US5] Worker read-back (`SELECT col::text … LIMIT 100`, `count(*)`), result types.
- [X] T025 [US5] Sandbox panel: stored rows per table; error line → "Row r of table t" with
  "Go to row"; `data.checkInSandbox` command.
- [X] T026 [US5] E2E `ui-data-sandbox.spec.ts` (`@stack`).

## Phase 9: Polish

- [X] T027 README (editor and engine), contract READMEs.
- [X] T028 Run format, lint, typecheck, web unit tests, engine pytest, the new local e2e specs;
  record what ran.

## As built (2026-12-08)

- **Row comment**: `-- Row <row ID>` instead of a table number: the engine's determinism test
  requires SQL that doesn't depend on the order of tables in the model (FR-031, sql-inserts.md).
- **Grid keys**: the grid stops propagation of the keys it handles, so the editor's global
  shortcuts (Delete = delete column, found by e2e) never act on a cell; Ctrl+Z/S still do. Cell
  attributes are `data-cell-row-id` / `data-cell-column-id`, apart from the canvas's.
- **Focus**: the grid focuses after two frames (a table menu returns focus to its trigger when it
  closes) and never pulls focus back from an edit started in between.
- **Worker**: a table without rows has no `rows` key (a serializer rule), so results of models
  without data are unchanged; `dotnet build` of the worker and orchestrator passes. The .NET test
  suites, `verify-goldens.mjs` (data-violation scripts) and `ui-data-sandbox.spec.ts` (`@stack`)
  run in CI: Docker isn't available here.
- **T013**: no separate component test; the grid's behaviour (types, NULL/default, keyboard,
  undo, paste, checks) is covered by the two e2e specs in real browsers.
- **Ran here**: format, lint, typecheck, web unit tests, engine pytest, `ui-data-grid.spec.ts` and
  `ui-data-checks.spec.ts` (chromium and firefox).

---

## Dependencies

Phase 2 → US2 checks → US1 grid → US2 UI → US3 → US4 → US5 → Polish. US4 needs only Phase 2 and
the engine checks; US5 needs US4.
