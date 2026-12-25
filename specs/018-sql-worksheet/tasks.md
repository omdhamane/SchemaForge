# Tasks: Read-only SQL Worksheet

**Input**: [spec.md](spec.md), [plan.md](plan.md), [phase0-findings.md](phase0-findings.md)

## Phase 1: Setup and governance (1a)

- [ ] T001 Set `.specify/feature.json` to `specs/018-sql-worksheet`, and copy in the Phase 0 findings and the binding plan.
- [ ] T002 Write `docs/adr/0018-sql-worksheet-read-only-queries.md`, and point ADR-0012 decision 4 to it (FR-060).

## Phase 2: Foundational (contracts)

- [ ] T003 In `packages/contracts/openapi/sandbox.v1.yaml`, add:
  - the worksheet-sessions paths;
  - the `WorksheetSession`, `WorksheetQuery`, `WorksheetResult`, `WorksheetColumn` and `WorksheetPosition` schemas;
  - the new error codes.
- [ ] T004 [P] In `schema-engine.v1.yaml`, add `POST /api/v1/sql/analyze` with the `SqlAnalysisRequest` and `SqlAnalysis` schemas.
- [ ] T005 [P] Add the six `worksheet-*` message schemas, and their channels and operations in `asyncapi/sandbox.v1.yaml`.
- [ ] T006 Regenerate:
  - widen the engine Kiota include to `/api/v1/sql/analyze`;
  - update `MessageSchemas` in both services (11 → 17);
  - update the contract tests.

## Phase 3: US2 — the query gate (1c, P1)

- [ ] T007 Write `services/schema-engine/native/libpg_query.lock` (version, URL, SHA-256). Add the engine Dockerfile build stage, the `/app/lib` and `/app/licenses` copies, and `SF_PG_QUERY_LIB` (FR-012).
- [ ] T008 Write the binding `src/schema_engine/sqlparse/pg_query.py`: parse, scan, the scan decoder, the version check and `ParseError`.
- [ ] T009 Port `analyze_select` to `src/schema_engine/sqlworksheet/analyze.py` (import change only). Add the `POST /api/v1/sql/analyze` route with the 100 KB cap (FR-010, FR-011, FR-013).
- [ ] T010 [P] Write the tests:
  - the `pg_query` marker and the skip;
  - binding unit tests (`cursorpos` base, scan offsets, the version);
  - the 110-query corpus as contract tests (SC-003);
  - the 100 KB performance test (p95 < 250 ms);
  - a Hypothesis fuzz test;
  - a route test;
  - a test that pglast is absent.
- [ ] T011 CI engine job: build `libpg_query.so` once (cached on the lock file) and export `SF_PG_QUERY_LIB`. Add an advisory check against the lock's `reviewed` date.

## Phase 4: US1, US3 and US5 — sandbox-db and worker (1b, P1)

- [ ] T012 Write `infra/sandbox-db/initdb/20-worksheet.sh` with the hba line, the template and `GRANT SET`, and copy it in the Dockerfile (FR-040, FR-041).
- [ ] T013 In `NpgsqlSandboxDatabase.cs`:
  - add the template argument;
  - add `CreateReaderAsync` and `GrantReadAsync`;
  - make teardown drop `ro_`, and include `ro_` in `ListRunNamesAsync`;
  - add the `QueryAsync` executor (FR-020, FR-021, FR-022).
- [ ] T014 Write the domain `WorksheetRunner`: limits, the answer, the SQLSTATE mapping and the fingerprint (FR-023, FR-024).
- [ ] T015 Write the application `WorksheetSessions` (start, query, cancel, end, expire, the per-worker semaphore), with the `IWorksheetDatabase` port (FR-003, FR-004, FR-025, FR-031).
- [ ] T016 Handle the worksheet messages in `ApiConsumer`: queries run off the dispatch thread, replies go to reply-to, cancel and end are handled, and the reaper ends expired sessions. Log `worksheet_query` without the SQL (FR-033).
- [ ] T017 [P] Write worker unit tests for `WorksheetRunner` and `WorksheetSessions`.
- [ ] T018 Write the worker integration tests (Testcontainers, hardened sandbox-db) for the S3 probes 00–28, each with its positive control, and the Npgsql single-statement check (SC-004).

## Phase 5: US1, US4 and US5 — orchestrator and gateway (1d)

- [ ] T019 Write the orchestrator domain: `WorksheetSession`, `WorksheetLimits` and the settings `SF_SANDBOX_WORKSHEET_*` (FR-032).
- [ ] T020 Write the application `WorksheetSessions` and its ports, and add `IEngine.AnalyzeSqlAsync` (FR-001, FR-005, FR-006, FR-030, FR-031).
- [ ] T021 Write `RedisWorksheetStore`, with Lua scripts for the session and query reservations, and `RabbitMqWorksheetBroker`.
- [ ] T022 Write `WorksheetEndpoints`, the body limit, DI and `WorksheetReaper`. Make the project delete end the project's worksheet sessions. Add the log lines.
- [ ] T023 [P] Write orchestrator unit tests: the quota order, owner checks, the gate's 422, 413, capacity, cancel, expiry and 410.
- [ ] T024 Add the gateway routes, the rate limit and the body limits in `routes.ts`, `server.ts` and `index.ts`, with route tests in `tests/worksheetRoutes.test.ts`.

## Phase 6: US1–US5 — the worksheet UI (1e)

- [ ] T025 Add the CodeMirror dependencies, `app/worksheet/worksheetApi.ts` and `worksheetStore.ts` (FR-053, FR-055).
- [ ] T026 Write `components/worksheet/sqlEditor.ts` (shadow root, lazy) and `WorksheetDialog.tsx` with `WorksheetResults.tsx`. Add the `sandbox.worksheet` command and the File menu item (FR-050, FR-051, FR-052, FR-054).
- [ ] T027 [P] Write Vitest tests for the store.
- [ ] T028 Write a stubbed e2e spec, `tests/e2e/ui-sql-worksheet.spec.ts`. It covers:
  - start, run, results, truncation, refusal with a marked position, cancel, end on close and the ended state;
  - zero CSP violations;
  - axe in every state;
  - the keyboard path (SC-006).

## Phase 7: Whole-stack checks and polish (1f)

- [ ] T029 Add to `verify-isolation.mjs`: user B against A's worksheet session (start, get, query, cancel, end) → identical 404.
- [ ] T030 Add to `verify-sandbox.mjs`: a worksheet journey through the stack (SELECT ok, DELETE refused 422, a catalog query refused, end), then no `run_`/`ro_` leftovers. Raise the worksheet rate limit in the CI container job.
- [ ] T031 Write the security review notes and `quickstart.md`. Run the requested checks.
