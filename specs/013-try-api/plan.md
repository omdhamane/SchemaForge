# Implementation Plan: Try API

**Branch**: `013-try-api` | **Date**: 2026-12-20 | **Spec**: [spec.md](spec.md)

## Summary

API sessions reuse the sandbox's run machinery. The orchestrator gets the revision and the
engine's script as it does for a run. It then asks a worker, over RabbitMQ request/reply
(direct reply-to), to start a session. The worker provisions a run-style database and role
(`run_<sessionId>`), runs the script, reads the catalog and keeps the database while the session
lives. The session's name stays in the worker's in-flight set, so the existing sweeper leaves it
alone. Calls are routed to that worker's own queue. The worker's **API runner**, a pure domain
module, turns each structured call into one parameterized statement. Values go in through
`json_populate_record(NULL::table, $n::json)`, so PostgreSQL converts them to each column's type,
and the results come out as `row_to_json`. The orchestrator stores sessions and quotas in Redis,
builds the OpenAPI 3.1 document from the catalog, and ends expired sessions. The worker ends them
too, on its own timer. The gateway forwards the new routes. The editor gets a Try API dialog.

## Technical Context

- .NET 10: orchestrator and worker, with xUnit unit tests.
- TypeScript 5 strict: gateway (Fastify, with Vitest) and web (React 19, zustand, with Vitest and
  Playwright).
- Contracts: OpenAPI 3.1 yaml, and AsyncAPI with JSON Schema 2020-12. The generated code is the
  web client (openapi-typescript) and the C# message records.
- No new dependency.
- Storage: Redis (sessions and quotas), and sandbox-db (session databases).

## Constitution Check

| Article | Check | Status |
| --- | --- | --- |
| I Spec-driven | spec, 5 clarifications, plan, tasks, analyze before code | Pass |
| II Boundaries | the gateway forwards, the orchestrator owns sessions and quotas, the worker owns databases; messages only over RabbitMQ | Pass |
| III Contracts | additive paths in sandbox.v1.yaml; 5 new message schemas; generated client and records; contract tests updated | Pass |
| IV Security | no SQL from the client (IV.6), an ADR for the expansion; parameterized SQL only; owner checks; quotas; limits; sanitizer and second scan; no new network member | Pass |
| V Testing | runner SQL and hostile-input unit tests; OpenAPI builder, quota and use-case unit tests; gateway route tests; web store tests; a stubbed e2e with axe | Pass |
| VII Observability | log lines `api_session_started/ended`, `api_call` (status, elapsed); never values or bodies | Pass |
| VIII UX | labelled controls, keyboard (Ctrl+Enter), polite status, focus kept in the dialog, axe | Pass |
| IX Simplicity | reuses provisioning, execution, introspection, teardown, sweeper and sanitizer; one runner module | Pass |

## Design

### Request path

```text
editor ──HTTP──▶ gateway ──HTTP──▶ orchestrator ──AMQP sandbox.api──▶ worker (API runner) ──▶ sandbox-db
                                   ◀─ direct reply-to (amq.rabbitmq.reply-to) ─┘
```

- `start` (routing key `start`) goes to queue `sandbox.api.start`: quorum, max length 20 with
  reject-publish, 30 s TTL. Any worker takes it.
- `call` and `end` use routing key `worker-<id>` to reach that worker's exclusive queue
  `sandbox.api.worker-<id>`. A call to a worker that is gone is returned (mandatory publish), and
  the session ends.
- Broker permissions: the orchestrator writes `sandbox.api`. The worker reads `sandbox.api` and
  `sandbox.api.start`, configures and binds its `sandbox.api.worker-*` queue, and writes
  `amq.default` (replies to `amq.rabbitmq.reply-to.*`). The broker still verifies user-id, and
  both sides check it.

### Runner SQL (worker domain `ApiRunner`)

T is `"schema"."table"`. Identifiers come from the catalog (quoted). Every value is `$n`.

| Operation | SQL |
| --- | --- |
| list | `SELECT row_to_json(r)::text FROM (SELECT <cols> FROM T AS x WHERE <preds> ORDER BY <keys> LIMIT $a OFFSET $b) r` (limit + 1 to compute `hasMore`) |
| predicate | `x."c" <op> (json_populate_record(NULL::T, $n::json))."c"`, with `$n` = `{"c": "<value>"}`; `x."c"::text LIKE/ILIKE $n`; `x."c" IS [NOT] NULL` |
| get | the list form with a primary-key predicate, LIMIT 2 |
| create | `INSERT INTO T AS x (<cols>) SELECT <cols> FROM json_populate_record(NULL::T, $1::json) RETURNING row_to_json(x)::text` (`DEFAULT VALUES` for `{}`) |
| update | `UPDATE T AS x SET "c" = p."c", … FROM json_populate_record(NULL::T, $1::json) AS p WHERE <pk preds> RETURNING row_to_json(x)::text` |
| delete | `DELETE FROM T AS x WHERE <pk preds> RETURNING 1` |

Statements run as the session role on a fresh connection, with `statement_timeout = 5s`. Calls in
one session are serialized (`CONNECTION LIMIT 1`). SQLSTATE class 23 maps to 409, class 22 to 400,
57014 to 504, and anything else to 500 `API_ERROR`. Messages pass `Sanitizer`.

### Orchestrator

- **Domain**: `ApiSession`, `ApiLimits`, `ApiQuotaDecision`, `OpenApiBuilder` (pure, 3.1).
- **Application**: `ApiSessions` (start, get, end, call, openapi, expire). Ports: `IApiSessionStore`
  (with quotas) and `IApiBroker`.
- **Infrastructure**: `RedisApiSessionStore` (`sbx:api:*` keys with TTLs; a sorted set by expiry;
  a Lua script for the quota check-and-reserve) and `RabbitMqApiBroker` (RPC over direct reply-to).
  `ApiSessionReaper` runs every 30 s.
- **Api**: `ApiSessionEndpoints`. The body limit is raised to 64 KB. The run body stays strictly
  `{revision}`.

### Gateway

- A new scope with its own rate limit (`SF_SANDBOX_API_RATE_LIMIT_PER_MINUTE`, default 120).
- Routes:
  - `POST /api/v1/projects/:projectId/api-sessions` (body 1 KB)
  - `GET` and `DELETE …/:sessionId`
  - `GET …/:sessionId/openapi.json`
  - `GET` and `POST …/rest/:table`
  - `GET`, `PATCH` and `DELETE …/rest/:table/:key` (body 64 KB)
- 413 answers `REQUEST_TOO_LARGE`.

### Web

- `app/tryApi/tryApiApi.ts`: the session calls go through the generated client. Calls to the
  generated API use the authed fetch, which keeps the raw status and body, and are timed with
  `performance.now()`.
- `app/tryApi/tryApiStore.ts`: the session, the endpoint list (derived from its tables), the
  form, the response, the expiry timer, and end on close or unload.
- `components/tryApi/TryApiDialog.tsx`, opened by the `sandbox.tryApi` command (File menu and
  palette).

## Project Structure

```text
packages/contracts/openapi/sandbox.v1.yaml             # + api-sessions paths, ApiSession, ApiTable…
packages/contracts/asyncapi/{sandbox.v1.yaml,schemas/api-*.json}
packages/contracts/generated/**                         # regenerated
infra/rabbitmq/definitions.template.json                # + sandbox.api exchange, sandbox.api.start, permissions
services/sandbox-worker/src/SandboxWorker.Domain/ApiRunner.cs
services/sandbox-worker/src/SandboxWorker.Application/ApiSessions.cs
services/sandbox-worker/src/SandboxWorker.Infrastructure/{Database/NpgsqlSandboxDatabase.cs, Messaging/ApiConsumer.cs}
services/sandbox-orchestrator/src/**/Api*.cs, OpenApiBuilder.cs, Endpoints/ApiSessionEndpoints.cs
services/api-gateway/src/routes.ts, server.ts
apps/web/src/app/tryApi/*, components/tryApi/*, tests/e2e/ui-try-api.spec.ts
docs/adr/0012-*.md (amended), docs/adr/0017-sandbox-api-sessions.md
```

## Complexity Tracking

| Addition | Why | Simpler alternative rejected |
| --- | --- | --- |
| RPC over RabbitMQ | calls must reach the worker that holds the session; the worker has no HTTP listener and must not get one | HTTP to the worker would add a listener on the sandbox network |
| Per-worker call queue | sessions live in one worker's memory | shared credentials across workers would widen the secret |

## Analysis (2026-12-20)

`/speckit-analyze` over spec, plan and tasks:

- **HIGH, fixed**: Constitution VII (observability) had no task. T011 and T016 now name the log
  lines, which never include values or bodies.
- **HIGH, fixed**: the plan's 500 `API_ERROR` was missing from FR-014. It is now listed.
- **MEDIUM, kept**: SC-001 and SC-002 (timings) have no automated measurement. They are checked by
  hand on the stack (quickstart).
- **LOW**: the endpoint path wording ("rest") appears in the plan only. The spec names the full
  path in FR-010.

Coverage: every FR has at least one task. No CRITICAL issues.
