# Tasks: Try API

**Input**: [spec.md](spec.md), [plan.md](plan.md)

## Phase 1: Setup

- [X] T001 Set `.specify/feature.json` to `specs/013-try-api`; create the spec folder.

## Phase 2: Foundational (contracts, broker, governance)

- [X] T002 Add the api-sessions paths, `ApiSession`, `ApiTable`, `ApiColumn` and `ApiLimits` schemas, and the new error codes to `packages/contracts/openapi/sandbox.v1.yaml`.
- [X] T003 [P] Add five message schemas to `packages/contracts/asyncapi/schemas/`: `api-session-start-requested`, `api-session-started`, `api-call-requested`, `api-call-answered`, `api-session-end-requested`. Add their channels and operations to `asyncapi/sandbox.v1.yaml`.
- [X] T004 Regenerate with `pnpm --filter contracts generate` (web client `generated/sandbox.ts`, C# `SandboxMessages.g.cs`). Update the schema counts in both services' `MessageSchemas` and the contract tests (6 → 11), and pin the new paths in `packages/contracts/tests/openapi.contract.test.ts`.
- [X] T005 [P] Add the `sandbox.api` exchange, the `sandbox.api.start` queue and binding, and the permissions to `infra/rabbitmq/definitions.template.json`.
- [X] T006 [P] Amend `docs/adr/0012-sandbox-threat-model-and-isolation.md` with the session lifetime and teardown. Write `docs/adr/0017-sandbox-api-sessions.md` (IV.6 expansion: structured requests, parameterized SQL only).

## Phase 3: US1 + US2 + US3 — runner and sessions (P1)

- [X] T007 [US1] Write unit tests for `ApiRunner` (catalog, list, filters, sort, paging, get, create, update, delete, errors, hostile input only in parameters) in `services/sandbox-worker/tests/SandboxWorker.UnitTests/Domain/ApiRunnerTests.cs`.
- [X] T008 [US1] Implement `services/sandbox-worker/src/SandboxWorker.Domain/ApiRunner.cs`: catalog from `IntrospectedTable`, `Plan(call)` to SQL or error, `Answer(rows)` to a JSON body with caps, and the SQLSTATE mapping.
- [X] T009 [US1] Implement `services/sandbox-worker/src/SandboxWorker.Application/ApiSessions.cs`: start (provision, execute, size check, introspect, register, kept in flight), call (serialized, expiry check), end, and expire due sessions. Add the `IApiDatabase` port.
- [X] T010 [US1] Implement `IApiDatabase.QueryAsync` in `NpgsqlSandboxDatabase.cs`: session role, `statement_timeout`, bound text parameters, rows read as text.
- [X] T011 [US1] Implement `services/sandbox-worker/src/SandboxWorker.Infrastructure/Messaging/ApiConsumer.cs`: the start queue, its own worker queue, user-id and schema checks, replies to `ReplyTo`, and the reaper every 15 s. Log `api_session_started`, `api_session_ended` and `api_call` (status and elapsed only; never values, bodies or SQL). Register it in `WorkerHost`.
- [X] T012 [P] [US1] Write unit tests for the worker's `ApiSessions` (start ok or failed, call routing, expiry, end) in `services/sandbox-worker/tests/SandboxWorker.UnitTests/Application/ApiSessionsTests.cs`.
- [X] T013 [US1] Implement the orchestrator domain: `ApiSession`, `ApiLimits`, `ApiQuotaDecision` in `SandboxOrchestrator.Domain/ApiSession.cs`.
- [X] T014 [US1] Implement the orchestrator application: `ApiSessions` with the ports `IApiSessionStore` and `IApiBroker` in `SandboxOrchestrator.Application/ApiSessions.cs`.
- [X] T015 [US1] Implement `RedisApiSessionStore` (sessions, active and hourly quotas, per-minute requests, the due set) and `RabbitMqApiBroker` (RPC, returned means gone, timeouts) in Infrastructure.
- [X] T016 [US1] Implement `ApiSessionEndpoints` (start, get, end, rest pass-through, openapi.json), raise the body limit to 64 KB, register DI and `ApiSessionReaper` in `ServiceHost`. Log `api_session_started` and `api_session_ended` (session, owner, reason).
- [X] T017 [P] [US1] Write unit tests for the orchestrator's `ApiSessions` (quota first, owner checks, call mapping, 410 after end, expiry) in `SandboxOrchestrator.UnitTests/Application/ApiSessionsTests.cs`.

## Phase 4: US4 OpenAPI (P2)

- [X] T018 [US4] Implement `OpenApiBuilder` (3.1 document from the session tables) in `SandboxOrchestrator.Domain/OpenApiBuilder.cs`.
- [X] T019 [P] [US4] Write unit tests for `OpenApiBuilder` (version, server, paths per table with and without a primary key, schemas, parameters) in `SandboxOrchestrator.UnitTests/Domain/OpenApiBuilderTests.cs`.

## Phase 5: Gateway

- [X] T020 Add the api-sessions routes, rate limit, body limits and 413 code in `services/api-gateway/src/routes.ts` and `server.ts`.
- [X] T021 [P] Write route tests in `services/api-gateway/tests/apiSessionRoutes.test.ts` (forwarded, token required, 413, unknown method 404).

## Phase 6: US1 – US5 playground (P1)

- [X] T022 [US1] Implement `apps/web/src/app/tryApi/tryApiApi.ts` and `tryApiStore.ts` (endpoints from tables, form, send, timing, expiry, end on close or unload).
- [X] T023 [US1] Implement `apps/web/src/components/tryApi/TryApiDialog.tsx`, the `sandbox.tryApi` command, the File menu item, and mount it in `App.tsx`.
- [X] T024 [P] [US1] Write Vitest tests for the store and the endpoint derivation in `apps/web/tests/unit/app/sandbox/tryApiStore.test.ts`.
- [X] T025 [US1] Write a stubbed e2e spec `apps/web/tests/e2e/ui-try-api.spec.ts` (start, list, create, error, download, end on close, refusal, axe, keyboard).

## Phase 7: Polish

- [X] T026 Write `quickstart.md` and the "As built" notes. Run format, lint, typecheck, the unit tests of the changed packages, and the new e2e spec.

## As built (2026-12-20)

- The web client is split into `tryApiApi.ts` (HTTP), `endpoints.ts` (endpoint derivation, request building) and `tryApiStore.ts`.
- The e2e spec covers start, list, a refused create (409), Ctrl+Enter, Download OpenAPI, end on close and End session, with axe. A refused start and expiry are covered by the Vitest tests.
- Not run locally (need the stack or a broker): the broker integration and contract suites of both services, the RabbitMQ permissions and direct reply-to, and a whole-stack journey. They run in CI.
