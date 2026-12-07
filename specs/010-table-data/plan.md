# Implementation Plan: Table data editor

**Branch**: `009-table-data` | **Date**: 2026-12-08 | **Spec**: [spec.md](spec.md)

## Summary

Rows become part of the model: an optional `data` section in canonical-schema v1 (additive).
The editor gets a data grid (dialog per table) whose every change is a model command, so undo,
dirty tracking, Save, autosave and revisions work unchanged. Nine data checks (`SF-V100` –
`SF-V108`) join the shared validation catalogue and run in both the editor and the engine,
proven by shared semantic fixtures (now compared as `{ code, targetId, columnId }`). The engine
appends one INSERT per row after the DDL, from values as escaped literals; any data error refuses
generation. The sandbox needs no new input: it already runs the engine's script for a saved
revision. ADR-0016 records that the script may now contain those INSERTs. After a successful run,
the worker reads back up to 100 rows per table and returns them.

## Technical Context

**Language/Version**: TypeScript 5 strict + React 19 (editor); Python 3.13 (engine); C# / .NET 10
(sandbox worker, orchestrator: contract types only).

**Primary Dependencies**: none new. Editor: zustand stores, the command core, Radix dialog.
Engine: FastAPI, Pydantic models generated from the schema. Worker: Npgsql.

**Storage**: the model document (local file or project revision). Nothing new server-side.

**Testing**: shared semantic fixtures for the checks (Vitest + pytest); unit tests for values,
equality, ordering, TSV parsing and commands; engine golden data scripts (also applied to
PostgreSQL 17 by `infra/sql/verify-goldens.mjs` in CI); component tests for the grid; Playwright
e2e `ui-data-*.spec.ts` (local, chromium and firefox) and `ui-data-sandbox.spec.ts` (`@stack`).

**Constraints**: CSP unchanged; ≤ 1,000 rows per table; checks for 1,000 × 20 in < 100 ms.

## Constitution Check

| Article | Check | Status |
| --- | --- | --- |
| I Spec-driven | spec, clarifications, plan, tasks, analyze before code | Pass |
| II Boundaries | Engine owns SQL text; editor never builds SQL; worker only reads back its own run database | Pass |
| III Contracts | Additive: optional `data`, Issue `columnId` + `row` target kind, RunResult `rows`; clients regenerated; versions bumped (minor) | Pass |
| IV.3 / IV.6 | Rows run only in the sandbox; ADR-0016 expands IV.6 to engine-generated INSERTs from model values; request stays `{ revision }` | Pass with ADR-0016 |
| IV.8 | Literals escaped, hostile-value tests, no user text in comments or identifiers | Pass |
| V.1, V.3 – V.6 | Test-first checks and generation; goldens; e2e per story; negative tests | Pass |
| VIII | Grid follows the ARIA grid pattern, keyboard-complete, WCAG 2.2 AA | Pass |
| IX | No new dependency or service | Pass |

**Post-design re-check**: Pass (ADR-0016 written with the feature).

## Project Structure

```text
packages/contracts/
├── canonical-schema/v1/canonical-schema.v1.json   # + data, Row, CellValue
├── openapi/schema-engine.v1.yaml                   # Issue: row, columnId (1.3.0)
├── openapi/sandbox.v1.yaml, asyncapi/schemas/run-result.json   # rows (1.1.0)
└── fixtures/canonical-schema/v1/{valid,semantic}/data-*.json, fixtures/sql/v1/valid/data-*.sql

services/schema-engine/src/schema_engine/
├── validation/values.py            # grammar, equality keys (§1, §2)
├── validation/rules/data.py        # SF-V100 – SF-V108
└── sqlgen/data.py                  # INSERT ordering and rendering

apps/web/src/
├── domain/data/{values,tsv}.ts, domain/commands/dataCommands.ts
├── domain/validation/rules/data.ts
├── app/registerDataCommands.ts, app/data/store.ts
└── components/data/DataGridDialog.tsx

services/sandbox-worker/…/Database/Catalog.cs (+ RowReader), Domain result types
docs/adr/0016-sandbox-runs-generated-inserts.md
```

## Complexity Tracking

None.
