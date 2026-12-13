# Implementation Plan: Faster data entry (CSV import and sample rows)

**Branch**: `011-data-csv-generate` | **Date**: 2026-12-13 | **Spec**: [spec.md](spec.md)

## Summary

Two editor-only additions to the feature 010 data grid. Both produce one data command each, so
undo/redo, dirty tracking, Save, autosave and revisions are unchanged, and SQL still comes only from
the engine.

- **CSV import**: a pure parser (`domain/data/csv.ts`: BOM, delimiter detection, RFC 4180 quoting,
  limits), a pure mapper (normalized header matching), a preview that runs the existing validation
  engine on the would-be model, and `data.importRows` (append | replace).
- **Sample rows**: a pure, seeded generator (`domain/data/generate.ts`, mulberry32) that orders
  tables by foreign keys, generates unique key values per type, takes foreign-key values from one
  parent row, and leaves identity and defaulted columns not set; `data.generateRows` applies all
  tables at once.

## Technical Context

TypeScript 5 strict, React 19, zustand; no new dependency. Tests: Vitest (parser, mapper,
generator property test over the shared fixtures × seeds, commands), Playwright e2e
(`ui-data-csv.spec.ts`, `ui-data-generate.spec.ts`, chromium and firefox, axe, CSP listener).
The engine is unchanged (its pytest suite still runs).

## Constitution Check

| Article | Check | Status |
| --- | --- | --- |
| I Spec-driven | spec, clarifications, plan, tasks, analyze before code | Pass |
| II Boundaries | editor only; the engine still writes INSERTs | Pass |
| III Contracts | no API or model change (rows use the 010 `data` section) | Pass (N/A) |
| IV Security | files read locally, size-limited before parsing; no SQL in the editor | Pass |
| V Testing | test-first parser/generator; property test; e2e per story | Pass |
| VIII UX | keyboard dialogs, labelled controls, WCAG 2.2 AA | Pass |
| IX Simplicity | no dependency; pure modules + two commands | Pass |

## Project Structure

```text
apps/web/src/domain/data/csv.ts            # parse, detect delimiter, map headers
apps/web/src/domain/data/generate.ts       # seeded sample rows
apps/web/src/domain/commands/dataCommands.ts   # + importRows, generateRows
apps/web/src/components/data/CsvImportDialog.tsx
apps/web/src/components/data/GenerateRowsDialog.tsx
apps/web/src/app/data/store.ts             # + dialog state
apps/web/tests/unit/domain/{csv,generate}.test.ts
apps/web/tests/e2e/ui-data-{csv,generate}.spec.ts
```

## Complexity Tracking

None.
