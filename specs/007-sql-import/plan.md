# Implementation Plan: SQL import

**Branch**: `007-sql-import` | **Date**: 2026-11-24 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/007-sql-import/spec.md`

## Summary

Add a PostgreSQL DDL import. The schema engine gets a new endpoint, `POST /api/v1/import-sql`,
routed by the API gateway. It tokenizes and parses the script with a hand-written, linear-time
lexer and recursive-descent parser for the supported subset, never executing anything. It builds
a canonical model document (format version 1, no positions) and a line-ordered report of
everything skipped, changed or in error.

The editor gets an "Import SQL…" dialog (paste or choose a file). It shows the summary and the
report, then on confirmation:

- lays the model out with the existing ELK auto-layout;
- signed out, opens it as a new local model;
- signed in, creates a new project (revision kind `import`).

Round-trip fidelity is proven on every golden SQL fixture: import, compare with the fixture's
model ignoring IDs and layout, then regenerate and compare byte for byte.

## Technical Context

**Language/Version**:

- Python 3.13 (schema engine, `uv`)
- Node.js 24 + TypeScript 5 strict (API gateway, editor)

**Primary Dependencies**:

- Engine: existing FastAPI, Pydantic v2, OpenTelemetry. **No new dependency**; the SQL lexer and
  parser are hand-written (research R1).
- Gateway: existing Fastify 5 routing and `@fastify/rate-limit`.
- Editor: React 19, the generated `openapi-fetch` client, the existing ELK layout worker.

**Storage**: N/A for the engine (stateless; the script is never stored). Signed in, the result is
stored as a project revision through the existing project API (feature 004).

**Testing**:

- Engine: pytest, test-first for the lexer, the parser and the model builder (Constitution V.1);
  a golden round-trip suite over every `fixtures/sql/v1/valid/*.sql` (V.3); import-report fixtures
  in `packages/contracts/fixtures/sql-import/v1`; security tests for limits, timeouts and
  hostile input (V.6); `openapi-core` contract tests (V.4); ruff and `mypy --strict`.
- Gateway: Vitest contract tests for the new route (size limit, rate limit, timeout, forwarding).
- Editor: Vitest component tests for the dialog; Playwright e2e (keyboard-only flow, axe in every
  state) locally, plus `@stack` e2e for the signed-in project import.

**Target Platform**: the existing Compose stack (Linux containers). Editor: current Chromium and
Firefox.

**Project Type**: web application (monorepo: SPA, services, shared contracts).

**Performance Goals**:

- A 1 MB / 100-table / 1,000-column script parsed and reported in < 2 s end to end (SC-003).
- Engine budget for that script: ≤ 500 ms of server time.
- Golden fixtures: < 100 ms each.

**Constraints**:

- Never execute SQL, never connect to a database (Constitution IV.3).
- Input ≤ 1 MiB (1,048,576 bytes), ≤ 10,000 statements, ≤ 3 s of parse time.
- Linear-time lexing and parsing; bounded nesting depth.
- Logs without script text or names (VII.2).
- Strict CSP unchanged; WCAG 2.2 AA.

**Scale/Scope**: one new endpoint, one engine package (`sqlimport`), one editor dialog with two
entry points and a dashboard quick action. No model changes.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Article | Check | Status |
| --- | --- | --- |
| I.1 – I.4 Spec-driven | spec, clarifications, plan, tasks, analyze before code; IDs on every task | Pass |
| II.2 – II.5 Boundaries | Parsing lives in the schema engine, which owns SQL and the naming and default grammars. The gateway only routes, limits and times out. The editor calls the gateway with a generated client. Project creation uses the project service's existing API. | Pass |
| III.1, III.2, III.4, III.6 Contracts | `/api/v1/import-sql` added to `schema-engine.v1.yaml` (additive, minor version 1.1.0). Clients regenerated; standard error envelope. | Pass |
| IV.3 Never execute SQL | Pure text parsing; a security test asserts the `sqlimport` package imports no database or subprocess module and the engine has no DB driver dependency. | Pass |
| IV.6 Sandbox | Unchanged: the sandbox still accepts only engine-generated DDL. An imported model goes through `generate-sql` like any other. | Pass |
| IV.8 ASVS L2 | Input limits, linear-time parsing, no evaluation, rate limiting at the gateway. | Pass |
| V.1, V.3 – V.6 Testing | Test-first parser and builder; golden round trip (and byte-identical regeneration) on every fixture; contract tests for gateway and engine; e2e per user story; negative tests for size, count, time and hostile input. | Pass |
| VI.3 Python | ruff, `mypy --strict`, Pydantic v2 for the request and response. | Pass |
| VII.2, VII.3 Observability | Structured logs with counts, size, duration and outcome only; spans and metrics for import. | Pass |
| VIII.1 – VIII.3 UX | Dialog and report keyboard-operable, WCAG 2.2 AA, design tokens. | Pass |
| IX.1, IX.2 Simplicity | No new infrastructure, no new dependency; one parser. | Pass |
| X.7 Compose | Runs in the existing stack; `e2e:container` covers it. | Pass |

No violations; Complexity Tracking is empty.

**Post-design re-check (after Phase 1)**: still Pass.

- The contract is additive (III.1).
- The parser stays inside the engine, with no new dependency (IX).
- The report codes and fixtures live in `packages/contracts` (III.3, V.4).
- The UI reuses feature 006's dialog, commands and tokens (VIII.3).

## Project Structure

### Documentation (this feature)

```text
specs/007-sql-import/
├── plan.md              # This file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   ├── import-sql-api.md     # Endpoint contract (summary of the OpenAPI addition)
│   ├── supported-subset.md   # Statements, clauses, type aliases, report codes
│   └── import-ui.md          # Dialog, entry points, keyboard and announcements
├── checklists/
│   ├── requirements.md
│   ├── review.md            # SC-002 steps and time, SC-003 performance (T016, T041)
│   └── quickstart-run.md    # quickstart results (T044)
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
packages/contracts/
├── openapi/schema-engine.v1.yaml          # + /api/v1/import-sql, ImportResult, ImportReportItem
├── fixtures/sql-import/v1/                # new: input .sql + expected report/model JSON
│   ├── unsupported/  types/  defaults/  errors/  limits/  names/
└── generated/                             # regenerated clients

services/schema-engine/
├── src/schema_engine/sqlimport/           # new package
│   ├── lexer.py        # tokens with line/column; strings, quoted identifiers, $tag$, comments
│   ├── statements.py   # split into statements (count cap, deadline)
│   ├── parser.py       # recursive descent over the supported subset → AST
│   ├── types.py        # PostgreSQL type names and aliases → canonical DataType
│   ├── build.py        # AST → canonical model (resolution after the whole script, names, IDs)
│   ├── report.py       # report items, codes (SF-I…), ordering
│   ├── ids.py          # ULID-style canonical IDs (research R8)
│   └── limits.py       # size, count, depth, deadline
├── src/schema_engine/api/routes.py        # + POST /import-sql
└── tests/
    ├── unit/sqlimport/                    # lexer, parser, types, build, report
    ├── golden/test_import_round_trip.py   # every fixtures/sql/v1/valid/*.sql
    ├── parity/test_import_fixtures.py     # fixtures/sql-import/v1
    ├── security/test_import_limits.py     # size, count, time, hostile input, no-DB imports
    └── contract/                          # openapi-core for /import-sql

services/api-gateway/
├── src/server.ts                          # API_ROUTES + /api/v1/import-sql (1 MiB, text/plain)
├── src/engineProxy.ts                     # forwards the body unchanged (no parsing)
└── tests/contract.test.ts, limits.test.ts, proxy.test.ts   # cases for the new route

apps/web/
├── src/app/sqlImport/                     # store, request, layout-before-load
├── src/components/dialogs/ImportSqlDialog.tsx
├── src/components/sqlImport/ImportReport.tsx
├── src/app/registerFileCommands.ts        # + model.importSql (File menu, palette)
├── src/components/dashboard/QuickActions.tsx  # + "Import SQL"
└── tests/  unit/  component/  e2e/ui-sql-import.spec.ts  e2e/ui-sql-import-project.spec.ts (@stack)
```

**Structure Decision**: extend the existing services in place. The engine gets one cohesive
package, `sqlimport`, next to `sqlgen`, reusing `validation/datatypes`, `validation/defaults` and
`validation/naming` for type names, the default grammar and derived names. The gateway gets one
route. The editor gets one dialog, reachable from three places. Shared fixtures live in
`packages/contracts` so the expected reports are reviewable data, as for validation parity.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

None.
