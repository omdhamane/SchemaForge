# Implementation Plan: Read-only SQL Worksheet

**Branch**: `018-sql-worksheet` | **Date**: 2026-12-25 | **Spec**: [spec.md](spec.md)

## Summary

A worksheet session is an API session (feature 013) with three differences:

- the database is cloned from the hardened `sf_worksheet_template`;
- a second, read-only role `ro_<id>` is created next to the owner role `run_<id>`;
- instead of structured calls, the worker runs one user SELECT at a time as that role, through a
  single prepared `DECLARE … CURSOR`.

The orchestrator owns the session, the quotas and the per-worker budget in Redis. Before a query
goes to the worker, it asks the schema engine's new `POST /api/v1/sql/analyze`. That endpoint is
built on a SchemaForge-owned ctypes binding to libpg_query 17-6.2.5, and it carries over
`analyze_select` from spike S1 unchanged. The gateway forwards the new routes. The editor gets a
SQL Worksheet dialog. Its CodeMirror editor is mounted in a shadow root and loaded lazily.

## Technical Context

- **Languages and tests**:
  - .NET 10 (orchestrator, worker), with xUnit unit tests and Testcontainers integration tests;
  - Python 3.13 (engine), with pytest and Hypothesis;
  - TypeScript 5 strict (gateway with Vitest; web with React 19, zustand, Vitest and Playwright).
- **New dependencies**:
  - libpg_query 17-6.2.5 (BSD-3, native, built in the engine image);
  - CodeMirror 6 packages for the web: `@codemirror/view`, `state`, `commands`, `language`,
    `lang-sql` and `autocomplete`, pinned to the versions in S2.
- **Storage**: Redis for sessions, quotas and the budget; sandbox-db for the session databases.

## Constitution Check

| Article | Check | Status |
| --- | --- | --- |
| I Spec-driven | spec, 5 clarifications, plan, tasks and analyze before code | Pass |
| II Boundaries | The gateway forwards. The orchestrator owns sessions, quotas and the budget. The engine analyses the query. The worker owns the databases. Messages go only over RabbitMQ | Pass |
| III Contracts | Additive paths in `sandbox.v1.yaml` and `schema-engine.v1.yaml`; 6 new message schemas; the clients and records are regenerated; contract tests are updated | Pass |
| IV Security | ADR-0018 expands IV.6. The database is the boundary: read-only role, read-only cursor, hardened template, hba, watchdog. Owner checks, quotas and limits; sanitiser and second scan; no new network member | Pass |
| V Testing | Engine contract corpus (110), performance and fuzz tests. Worker integration probes (S3 00–28 plus the Npgsql single statement). Orchestrator quota and use-case tests; gateway route tests; web store tests; a stubbed e2e under the CSP with axe and keyboard checks | Pass |
| VII Observability | `worksheet_session_started` and `worksheet_session_ended`; `worksheet_query` logs length, sha256, outcome, rows, truncation and elapsed, and never SQL text or values | Pass |
| VIII UX | A labelled editor; keyboard use (Ctrl+Enter, Escape then Tab); polite status; axe in every state | Pass |
| IX Simplicity | Reuses API-session provisioning, teardown, reaper, sweeper, broker RPC, sanitiser and watchdog. One new domain module per service | Pass |

## Design

### Request path

```text
editor ─▶ gateway ─▶ orchestrator ─HTTP─▶ engine /sql/analyze   (refusal → 422, no worker contact)
                         │
                         └─AMQP sandbox.api (start | worker-<id>)─▶ worker ─▶ sandbox-db (ro_<id>)
                         ◀── direct reply-to ──────────────────────┘
```

- **Messages**: the same exchange, start queue and per-worker queues as API sessions, with six new
  event types:
  - `WorksheetSessionStartRequested` and `WorksheetSessionStarted`;
  - `WorksheetQueryRequested` and `WorksheetQueryAnswered`;
  - `WorksheetQueryCancelRequested`;
  - `WorksheetSessionEndRequested`.

  The schema count in both services goes from 11 to 17.
- **The worker runs queries off the consumer thread.** A query message is answered from a task,
  so a 30 s query doesn't hold one of the consumer's dispatch slots, and a cancel can arrive while
  it runs.

### Engine (`services/schema-engine`)

- **Binding** `schema_engine/sqlparse/pg_query.py` (ctypes):
  - bound: `pg_query_parse_opts`, `pg_query_scan`, `pg_query_free_parse_result` and
    `pg_query_free_scan_result`;
  - loads the library from `SF_PG_QUERY_LIB` (default `/app/lib/libpg_query.so`) and checks that
    the JSON `version` is `170007`;
  - `parse_json(sql) -> str` raises `ParseError(message, char_index)`, where
    `char_index = cursorpos - 1`, or `None` when cursorpos is 0. `cursorpos` is PostgreSQL's
    1-based character position; the corpus's syntax cases check this;
  - `scan(sql) -> list[Token(start, end, name, kind)]`, with byte offsets converted to character
    offsets. That matches pglast's interface, so `analyze_select` stays unchanged. A small varint
    reader decodes `ScanResult`, and the token names come from a table of the `Token` enum.
- **Analyser** `schema_engine/sqlworksheet/analyze.py`: the spike's `analyzer.py`, with the import
  replaced.
- **Endpoint** `POST /api/v1/sql/analyze`. It takes `{sql, tables[]}`, where `sql` is at most
  100 KB of UTF-8. It returns 200 `{allowed, issues[{code, message, position?}]}`, or 413
  `QUERY_TOO_LARGE`.
- **Build**: a `libpg_query` build stage in the engine Dockerfile on the pinned alpine digest, with
  the version and SHA-256 checked against `native/libpg_query.lock`.
  - `make build_shared`, stripped, with `SOURCE_DATE_EPOCH`;
  - copied to `/app/lib`, and `LICENSE` to `/app/licenses/libpg_query.LICENSE`.
- **Tests**: tests marked `pg_query` are skipped when the library is missing (Windows). The CI
  engine job builds the library, caches it, and exports `SF_PG_QUERY_LIB`.

### Worker (`services/sandbox-worker`)

- **sandbox-db**: `infra/sandbox-db/initdb/20-worksheet.sh` adds:
  - the hba regex line, placed before `sameuser`;
  - `sf_worksheet_template` with its catalog revokes;
  - `GRANT SET ON PARAMETER temp_file_limit TO sandbox_admin`.
- **Provisioning** `ProvisionAsync(run, template)`: the run path stays as it is; the template is
  an argument.
- **The read-only role**: `IWorksheetDatabase.CreateReaderAsync(run, reader, limits)` then
  `GrantReadAsync(run, reader, tables)`, as in ADR-0018 decision 3.
- **Teardown** drops `ro_<id>` as well. `ListRunNamesAsync` also returns `ro_<id>` roles, and the
  sweeper maps them to `run_<id>` before it checks the in-flight set.
- **Executor** `IWorksheetDatabase.QueryAsync`. It connects as `ro_<id>` without pooling, then:
  1. runs `BEGIN READ ONLY` and the `SET LOCAL`s;
  2. sends `DECLARE worksheet NO SCROLL CURSOR FOR <sql>` with one positional parameter, so Npgsql
     uses raw mode and never splits on `;` (FR-020). An integration test checks this;
  3. runs `FETCH 500 FROM worksheet`, with all result types read as text
     (`AllResultTypesAreUnknown`), until the row or byte cap;
  4. runs `ROLLBACK`.

  `WatchAsync` provides cancel-then-terminate. A user cancel signals the same backend.
- **Domain** `WorksheetRunner`: limits, the answer shape, the SQLSTATE mapping and the fingerprint.

  | Condition | Code |
  | --- | --- |
  | 57014 or 57P01 after a watchdog cancel, or 25P03 | `QUERY_TIMEOUT` |
  | after a user cancel | `QUERY_CANCELLED` |
  | 53xxx (except 53300) or 54xxx | `QUERY_RESOURCE_LIMIT` |
  | 53300 | `WORKSHEET_BUSY` |
  | anything else | `QUERY_ERROR`, with the message sanitised |
- **Application** `WorksheetSessions`: start, query, cancel, end, expire and end all, plus a
  `SemaphoreSlim(perWorker)` that answers `capacity` when it is full.

### Orchestrator

- **Domain**:
  - `WorksheetSession`;
  - `WorksheetLimits`, with defaults that match FR-032 and are read from
    `SF_SANDBOX_WORKSHEET_*`;
  - `WorksheetQuota`.
- **Application**: `WorksheetSessions` (start, get, end, query, cancel, expire, end for project),
  with the ports `IWorksheetStore`, `IWorksheetBroker` and the new `IEngine.AnalyzeSqlAsync`.
- **A query**, in order:
  1. the owner and expiry checks;
  2. the size check (413);
  3. the engine's analysis (422);
  4. `ReserveQueryAsync`, a Lua script that checks the hour, the user's running queries and the
     worker's running queries in one step, and counts nothing when it refuses;
  5. the broker RPC (wait = timeout + 10 s);
  6. the release.

  A worker `capacity` answer releases the query and removes its hourly entry.
- **Redis keys**:
  - `sbx:ws:session:{id}`;
  - `sbx:ws:user:{owner}:active` and `:started` (the session quota);
  - `sbx:ws:user:{owner}:queries` (hour) and `:running`;
  - `sbx:ws:worker:{id}:running`;
  - `sbx:ws:due`.

  Each "running" entry is scored by its deadline, so an orchestrator crash can't leak a slot.

### Gateway

The routes, in a scope with its own rate limit (`SF_SANDBOX_WORKSHEET_RATE_LIMIT_PER_MINUTE`,
default 120):

| Route | Body limit |
| --- | --- |
| `POST /api/v1/projects/:projectId/worksheet-sessions` | 1 KB |
| `GET` and `DELETE …/:sessionId` | — |
| `POST …/:sessionId/queries` | 256 KB (the orchestrator enforces 100 KB of SQL) |
| `DELETE …/:sessionId/queries/:queryId` | — |

### Web

- `app/worksheet/worksheetApi.ts`: the HTTP client.
- `app/worksheet/worksheetStore.ts` holds:
  - the phase, the session and the SQL per project (in memory);
  - the running query id, the result or error, and the expiry.
- `components/worksheet/WorksheetDialog.tsx` is opened by the `sandbox.worksheet` command (File
  menu and palette). It contains:
  - a lazily imported `sqlEditor.ts`: CodeMirror in an open shadow root, with the label and help
    inside it, an `EditorView.theme`, a non-scrolling completion list, `Mod-Enter` and
    position marking;
  - `WorksheetResults.tsx`: a focusable, labelled scroll region with a table.

## Project Structure

```text
docs/adr/0018-sql-worksheet-read-only-queries.md, 0012 (amended)
infra/sandbox-db/initdb/20-worksheet.sh, Dockerfile
packages/contracts/openapi/{sandbox,schema-engine}.v1.yaml, asyncapi/{sandbox.v1.yaml,schemas/worksheet-*.json}, generated/**
services/schema-engine/{Dockerfile,native/libpg_query.lock,src/schema_engine/{sqlparse,sqlworksheet}/**,tests/**}
services/sandbox-worker/src/**/Worksheet*.cs, NpgsqlSandboxDatabase.cs, ApiConsumer.cs; tests/**
services/sandbox-orchestrator/src/**/Worksheet*.cs, Upstreams.cs, ServiceSettings.cs, ServiceHost.cs; tests/**
services/api-gateway/src/{routes,server,index}.ts, tests/worksheetRoutes.test.ts
apps/web/src/{app,components}/worksheet/**, tests/{unit,e2e}/**worksheet*
infra/compose/{verify-sandbox,verify-isolation}.mjs, .github/workflows/ci.yml
```

## Complexity Tracking

| Addition | Why | Simpler alternative rejected |
| --- | --- | --- |
| Native parser in the engine | A real PostgreSQL grammar is needed for reasons and positions; the GPL wrapper isn't acceptable | A hand-written SQL lexer can't classify CTEs, subqueries and functions reliably |
| Second database role | The owner role can write; containment needs a role that can only read | Reusing `run_<id>` with READ ONLY alone: `SET TRANSACTION READ WRITE` re-opens it (S3 probe 13) |
| Hardened template | Catalog ACLs are per database, and `sandbox_admin` isn't a superuser | Cluster-wide revokes need a superuser at run time |

## Analysis (2026-12-25)

`/speckit-analyze` over the spec, plan and tasks:

- **HIGH, fixed**: The query order didn't say where a refusal is counted. FR-030 and FR-031
  exclude gate refusals and capacity refusals from the hourly quota. The plan now runs the
  analysis before the reservation, the Lua script counts nothing when it refuses, and a worker
  `capacity` answer removes its hourly entry.
- **HIGH, fixed**: The consumer runs on a fixed number of dispatch slots. Four 30 s queries
  would have blocked cancels and API calls on that worker. Queries now run off the dispatch
  thread (plan, worker; T016).
- **HIGH, fixed**: FR-020 needs one statement over the extended protocol. Npgsql splits
  parameterless commands on `;` by default. The executor uses positional-parameter raw mode, and
  T018 tests it.
- **MEDIUM, kept**: Nothing measures SC-001 and SC-002 (timings) automatically. They are checked
  by hand on the stack.
- **MEDIUM, kept**: FR-013 is measured natively on the CI runner, not inside the engine image.
  Both use the same `.so` and Python version.
- **MEDIUM, deferred**: 1f's screen-reader pass (NVDA/VoiceOver) is manual and isn't part of this
  change. axe and the accessibility-tree checks are automated (T028).
- **LOW, fixed**: In the spec, FR-033 came before FR-032, and FR-055 before FR-054. They are now
  in order.

Coverage: every FR has at least one task. No CRITICAL issues.
