# Tasks: Faster data entry (CSV import and sample rows)

**Input**: spec.md, plan.md. Tests first for the pure modules (Constitution V.1).

## Phase 1: Foundational

- [X] T001 [P] Unit tests, then `apps/web/src/domain/data/csv.ts`: decode (strict UTF-8, BOM,
  1 MB), detect delimiter, parse RFC 4180 (quotes, `""`, line breaks, CRLF), header + ≤ 1,000 rows,
  ragged rows; `matchHeaders` (normalized names). Tests in `tests/unit/domain/csv.test.ts`.
- [X] T002 [P] Unit tests, then `apps/web/src/domain/data/generate.ts`: table order, per-type unique
  values within length/precision, foreign keys from one parent row, self-references, identity and
  defaults not set, determinism, refusals. Property test: every valid shared fixture × seeds 1–20
  → zero data issues. Tests in `tests/unit/domain/generate.test.ts`.
- [X] T003 Commands `data.importRows` (append | replace, 1,000 limit) and `data.generateRows` (all
  tables, one step) in `domain/commands/dataCommands.ts`, with unit tests.

## Phase 2: US1 CSV import (P1)

- [X] T004 [US1] `components/data/CsvImportDialog.tsx`: file input (button), delimiter choice,
  mapping selects, preview with per-cell problems (validation on the would-be model), Append /
  Replace, "Import" / "Import with n problems"; refusals in an alert. Command `data.importCsv`
  (grid toolbar, palette).
- [X] T005 [US1] E2E `tests/e2e/ui-data-csv.spec.ts`: US1 AS1 – AS6, keyboard, axe, CSP listener.

## Phase 3: US2 sample rows (P1)

- [X] T006 [US2] `components/data/GenerateRowsDialog.tsx`: count per table, seed, Replace, refusal
  alert, announcement. Command `data.generate` (grid toolbar, palette).
- [X] T007 [US2] E2E `tests/e2e/ui-data-generate.spec.ts`: US2 AS1 – AS5, keyboard, axe.

## Phase 4: Polish

- [X] T008 README (editor), quickstart; run format, lint, typecheck, web unit tests, engine pytest,
  the new e2e specs.

## As built (2026-12-13)

- **Identity columns** referenced by a foreign key get explicit values (FR-013 as clarified):
  otherwise a child row could never point at a parent whose key the database assigns later.
- **Coverage**: every valid shared fixture generates 20 rows per table for seeds 1 – 20 with zero
  data issues and no refusal; 1,000 rows in each table of data-basic generate in well under 1 s.
- **Ran**: format, lint, typecheck, web unit tests, engine pytest (unchanged engine),
  `ui-data-csv.spec.ts` and `ui-data-generate.spec.ts` (chromium and firefox).

---

## Dependencies

T001, T002 → T003 → US1, US2 (independent) → T008.
