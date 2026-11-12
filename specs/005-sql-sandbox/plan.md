# Implementation Plan: Safe SQL Sandbox (MVP 2)

**Branch**: `005-sql-sandbox` | **Date**: 2026-11-12 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/005-sql-sandbox/spec.md`

## Summary

A signed-in user runs the SQL of a saved project revision in a throwaway PostgreSQL 17 database and
sees the status, the log, the script and the tables, columns, constraints and indexes PostgreSQL
built. The browser sends only a project ID and a revision number. The server generates the script
itself, so no SQL ever comes from the client (FR-001 – FR-005).

The design adds six Compose services (plus a one-shot secrets job) and three networks:

- **sandbox-orchestrator** (ASP.NET Core 10, on `internal`, `sandbox-queue` and `sandbox-state`):
  - verifies the user token;
  - checks quotas and queue depth atomically in Redis;
  - reads the revision from project-service with the user's token;
  - has the engine generate the script;
  - stores the run and publishes the job to RabbitMQ;
  - tracks status from worker events and serves results until they expire (R7, R9).
- **sandbox-worker** (.NET 10 host, on `sandbox`, `sandbox-queue` and `sandbox-telemetry`; it can
  reach the broker, `sandbox-db` and its own collector, nothing else):
  - takes jobs two at a time and checks their fingerprint;
  - creates a database and a role per run in **sandbox-db**;
  - runs the script with a hard 30 s deadline, then introspects and sanitizes the result;
  - always drops the database and role, and publishes the outcome (R2 – R4, R10 – R12).
- **sandbox-db** (PostgreSQL 17, `sandbox` only): data on `tmpfs`, no extensions but `plpgsql`,
  only reachable from the worker (R2, R3, R5).
- **rabbitmq** (`sandbox-queue` only) and **redis** (`sandbox-state` only). Both have no published
  ports and per-start credentials (R6 – R8).
- **sandbox-otel-collector** (`sandbox-telemetry` only): a second instance of the existing collector
  image with its debug-only exporter, so the worker's telemetry never reaches a component on
  `internal` (R5).

ADR-0006 rule 3 holds: nothing joins both `sandbox` and `internal`. The only path from the
application to the executor is a queue message. The worker never has the Docker socket. Docker
isolation is accepted for local, trusted use only; production needs a microVM-class layer
(ADR-0012, Constitution IV.4).

The editor gains a Sandbox panel (result, log, script, history) and a "Run in sandbox" command for
server projects. It polls the run's status every second while the panel is open (R14).

## Technical Context

**Language/Version**:

- C# 14 on .NET 10 LTS: sandbox-orchestrator and sandbox-worker (new); project-service changed.
- Node.js 24 + TypeScript 5 strict: gateway and editor.
- Python 3.13: schema engine (changed: per-caller credentials only).

**Primary Dependencies**:

- Orchestrator:
  - ASP.NET Core 10 minimal APIs;
  - `RabbitMQ.Client` 7 (new);
  - `StackExchange.Redis` 2 (new);
  - `Microsoft.IdentityModel.JsonWebTokens` (token verification, as project-service);
  - OpenTelemetry .NET.
- Worker:
  - .NET generic host;
  - `Npgsql` (new to this service; already used by EF in 004);
  - `RabbitMQ.Client` 7;
  - OpenTelemetry .NET.
- Contracts: AsyncAPI 3.0 document and JSON Schema 2020-12 message schemas (new folder
  `packages/contracts/asyncapi/`). Code generation: Kiota for the orchestrator's C# clients and
  NJsonSchema for the C# message types, into `packages/contracts/generated/dotnet/` (III.4).
- Images, pinned by digest:
  - `rabbitmq:4-alpine` and `redis:8-alpine` (new);
  - `schemaforge/sandbox-db`, built from `postgres:17-alpine`;
  - `mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled` (orchestrator) and
    `runtime:10.0-noble-chiseled` (worker).

**Storage**: Redis only (no persistence, TTLs; [data-model.md](data-model.md)). `sandbox-db` is an
execution target, not storage: `tmpfs`, dropped per run. Nothing is written to the project or
identity databases.

**Testing**: xUnit v3 + coverlet, Testcontainers (RabbitMQ, Redis and the `sandbox-db` image),
`WebApplicationFactory`, OpenAPI and AsyncAPI/JSON Schema contract tests, Vitest, Playwright
`e2e:container` + axe, `verify-stack.mjs` (extended) and `verify-sandbox.mjs` (new, R17).

**Target Platform**: Linux containers on Docker Compose v2.23+, as in 004. Editor: current
Chromium and Firefox.

**Project Type**: web application (monorepo: SPA, gateway, five services, shared contracts).

**Performance Goals**:

- Perf model from request to shown result in under 15 s, median of 5 runs (SC-001).
- A refusal ("busy" or quota) in under 1 s (SC-006).
- Status changes visible within 2 s (FR-020).

**Constraints**:

- IV.3 – IV.6:
  - only engine DDL;
  - never against an application database;
  - the hardening of FR-014 – FR-015;
  - no Docker socket.
- No secrets committed and no `.env` needed (R8).
- No CSP change: polling uses the existing `connect-src 'self'`.
- Images pass the HIGH/CRITICAL scan gate.
- The 004 owner rules apply to every run operation (404 identical for others).

**Scale/Scope**:

- Local stack, a handful of trusted users.
- 2 runs executing at once, 50 waiting.
- 5 REST operations and 4 message types.
- 6 new Compose services (orchestrator, worker, sandbox-db, rabbitmq, redis,
  sandbox-otel-collector) plus the one-shot `sandbox-secrets` job.
- 3 new networks, 4 new volumes, 3 ADRs.

**Dependency on feature 004**: feature 004 is merged (PR #8, `4ecd74c`) and this branch contains
it. The design was reconciled with its code on 2026-11-12. The
orchestrator relies on 004's:

- projects API;
- JWKS file and token format;
- service-credential pattern;
- error envelope;
- gateway route table.

004's Phase 10 is still open (T093 – T098). 005's T008 and T024 extend the CI container job and
`verify-stack` checks that 004's T093 and T094 complete. If those are still open when 005 starts,
T008 also adds 004's images to the scan, and T024 adds check 8 for the 004 services.

All Technical Context items are resolved; [research.md](research.md) records decisions R1 – R19.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Article | Requirement | Pre-research | Post-design | Evidence |
|---|---|---|---|---|
| I.1 – I.2 | spec/plan/tasks; requirement IDs | ✅ spec with 5 clarifications | ✅ | contracts and tasks cite FR/SC IDs |
| I.3 | analyze before implement | ⏳ after `/speckit-tasks` | ⏳ | — |
| I.4 | deviations as ADRs | ✅ | ✅ | ADR-0012 threat model; ADR-0013 RabbitMQ + Redis; ADR-0014 per-caller credentials (amends ADR-0007 and the 004 services) |
| II.1 | ownership | ✅ | ✅ | `services/sandbox-orchestrator`, `services/sandbox-worker`, `infra/sandbox-db`; their contracts; CODEOWNERS `@omdhamane` |
| II.2 | no shared database | ✅ | ✅ | the orchestrator reads projects through project-service's API (R9); Redis is the orchestrator's own; `sandbox-db` is the worker's execution target only |
| II.3 | no source imports | ✅ | ✅ | the orchestrator and worker share only `packages/contracts` (AsyncAPI schemas) |
| II.4 | gateway without business logic | ✅ | ✅ | routes, token check, rate limit and credential only; quotas in the orchestrator (R15) |
| III.1 – III.2 | `/api/v1`, OpenAPI 3.1, AsyncAPI for events | ✅ | ✅ | [sandbox.v1.yaml](contracts/sandbox.v1.yaml), [sandbox-events.v1.yaml](contracts/sandbox-events.v1.yaml) |
| III.4 | generated clients, drift fails CI | ✅ | ✅ | editor client (openapi-typescript), orchestrator upstream clients (Kiota) and message types (NJsonSchema) all generated into `packages/contracts`; `contracts:check` regenerates and diffs (R1, R16) |
| III.5 | event fields; idempotent consumers | ✅ | ✅ | envelope in every message; CAS status transitions; worker duplicate detection (R10, R16) |
| III.6 | error envelope; 409; 422 | ✅ | ✅ | `PROJECT_ARCHIVED` 409, `MODEL_INVALID`/`VALIDATION_FAILED` 422, `RUN_QUOTA` 429, `SANDBOX_BUSY` 503 ([api.md](contracts/api.md)) |
| IV.1 | service identity everywhere; self-authorization | ✅ | ✅ | per-caller tokens (ADR-0014); broker-verified `user-id` on messages (R6); the orchestrator verifies the user token itself |
| IV.2 | authorization on every project read/write | ✅ | ✅ | owner checked by project-service on run creation; run owner checked on every read; cross-user suite |
| IV.3 | untrusted SQL never against a persistent application database | ✅ | ✅ | scripts run only in `sandbox-db` (tmpfs, no application data, dropped per run; R2) |
| IV.4 | Docker not sufficient; production needs microVM by ADR | ✅ | ✅ | ADR-0012: local, trusted use only; production blocked until a microVM-class ADR (R19) |
| IV.5 | worker hardening list | ✅ | ✅ | non-superuser run roles, no outbound network, no internal or metadata access (the worker reaches only the broker, `sandbox-db` and its own collector; the orchestrator's listener refuses the queue subnet), the limits of R4, `cap_drop: ALL`, read-only root, no socket; proven by `verify-sandbox.mjs` (R17) |
| IV.6 | only engine DDL | ✅ | ✅ | the client can't send SQL; script from the engine; fingerprint check at the worker (R9, R10) |
| IV.7 | no committed secrets | ✅ | ✅ | per-start credentials (R8); verify-stack check 7 extended |
| IV.8 | ASVS L2; scans | ✅ | ✅ | Trivy on 5 new images; OSV on lock files |
| V.1 – V.2 | test-first domain; 80 % | ✅ | ✅ | state machine, quota mapping, sanitizer, introspection ordering |
| V.3 | DDL goldens | n/a | n/a | engine output unchanged; the worker tests reuse the goldens |
| V.4 | contract tests | ✅ | ✅ | OpenAPI responses, AsyncAPI messages, request fuzzing (SC-005) |
| V.5 | e2e per journey | ✅ | ✅ | US1, US2, US4 – US6 in `e2e:container`; US3 in `verify-sandbox.mjs` (an operator journey, not a UI one) |
| V.6 | negative security tests | ✅ | ✅ | cross-user, injection (SQL fields, forged messages, mismatched fingerprints), timeouts, isolation probes |
| V.8 | recorded evidence | ✅ | ✅ | `verify-sandbox-result.txt`, perf and burst reports in quickstart |
| VI.2 | .NET clean layers, analyzers as errors | ✅ | ✅ | both services |
| VII.1 – VII.5 | health, JSON logs, OTel, READMEs | ✅ | ✅ | orchestrator and worker are services (VII.5); the worker's telemetry goes over `sandbox-telemetry` (R5) |
| VIII.1 – VIII.3 | WCAG 2.2 AA, keyboard, tokens | ✅ | ✅ | [editor-ui.md](contracts/editor-ui.md) |
| IX.1 | new infrastructure needs an ADR | ✅ | ✅ | RabbitMQ and Redis (ADR-0013); `sandbox-db` (ADR-0012) |
| IX.2 | vertical slice | ✅ | ✅ | US1 slice first (one run end to end), then quotas, history, cancel |
| X.7 | runs in Compose | ✅ | ✅ | quickstart §3 – §6 |

**Result**: PASS before research and after design. No violations; Complexity Tracking lists the
justified additions.

## Project Structure

### Documentation (this feature)

```text
specs/005-sql-sandbox/
├── plan.md                     # This file
├── research.md                 # Phase 0 (R1 – R19)
├── data-model.md               # Phase 1
├── quickstart.md               # Phase 1
├── contracts/
│   ├── sandbox.v1.yaml          # OpenAPI 3.1 draft → packages/contracts/openapi/ (Foundation)
│   ├── sandbox-events.v1.yaml   # AsyncAPI 3.0 draft → packages/contracts/asyncapi/ (Foundation)
│   ├── api.md                   # behaviour per layer, status codes, ordering of checks
│   ├── execution.md             # worker steps, privileges, limits, sanitization, teardown
│   ├── compose-stack.md         # services, networks, volumes, stack and containment checks
│   └── editor-ui.md             # Sandbox panel, commands, states, accessibility
├── checklists/requirements.md
└── tasks.md                    # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
services/
├── sandbox-orchestrator/                  # new
│   ├── SandboxOrchestrator.slnx, Dockerfile, README.md
│   ├── src/SandboxOrchestrator.Domain/    # Run, RunStatus transitions, QuotaDecision, limits
│   ├── src/SandboxOrchestrator.Application/   # RequestRun, GetRun, ListRuns, GetScript, CancelRun,
│   │                                      #   ApplyWorkerEvent; ports (projects, engine, store, queue)
│   ├── src/SandboxOrchestrator.Infrastructure/  # Redis store + Lua scripts, RabbitMQ publisher and
│   │                                      #   consumers, project-service and engine clients, JWKS reader
│   ├── src/SandboxOrchestrator.Api/       # endpoints, credential middleware, errors, health, telemetry
│   └── tests/SandboxOrchestrator.{UnitTests,IntegrationTests,ContractTests}/
├── sandbox-worker/                        # new
│   ├── SandboxWorker.slnx, Dockerfile, README.md
│   ├── src/SandboxWorker.Domain/          # Sanitizer, ErrorPosition, IntrospectionResult, Deadline
│   ├── src/SandboxWorker.Application/     # ExecuteRun, Sweep, Cancel; ports (database, queue)
│   ├── src/SandboxWorker.Infrastructure/  # Npgsql provisioning, execution, catalog queries;
│   │                                      #   RabbitMQ consumer and publisher
│   ├── src/SandboxWorker.Host/            # host, health (--probe), containment probes (fixed scripts)
│   └── tests/SandboxWorker.{UnitTests,IntegrationTests,ContractTests}/
├── project-service/                       # changed: accepts the orchestrator's credential (ADR-0014)
├── schema-engine/                         # changed: per-caller credentials (ADR-0014)
└── api-gateway/                           # changed: sandbox routes, orchestrator credential

infra/
├── sandbox-db/Dockerfile, sf-entrypoint.sh, postgresql.conf, pg_hba.conf   # R2 – R4
├── rabbitmq/rabbitmq.conf, definitions.template.json                        # R6
├── redis/redis.conf, users.acl.template                                     # R7
├── sandbox-secrets/                        # one-shot job: per-start passwords and rendered files (R8)
├── compose/verify-stack.mjs                # + new services' hardening and reachability
└── compose/verify-sandbox.mjs              # new: containment, teardown, burst (R17)

packages/contracts/
├── openapi/sandbox.v1.yaml                 # new
├── asyncapi/sandbox.v1.yaml + schemas/*.json   # new
└── scripts/generate.ts                     # + sandbox client; message schema checks

apps/web/src/
├── app/sandbox/                            # sandboxApi, runStore (polling), registerSandboxCommands
└── components/sandbox/                     # SandboxPanel, RunResult, RunLog, RunScript, RunHistory

compose.yaml                                # + 5 services, 1 job, 3 networks, volumes; anchor removed
.github/workflows/ci.yml                    # + 2 .NET services; container job runs verify-sandbox
tools/verify.cmd                            # + orchestrator/worker format, test, coverage; verify-sandbox
docs/adr/0012-*.md, 0013-*.md, 0014-*.md
CODEOWNERS, README.md
```

**Structure Decision**: two services under `services/` with the clean split of VI.2. Configuration
for the three infrastructure images lives under `infra/`, as `infra/postgres` does in 004. The
editor additions follow the `src/app` and `src/components` split.

## Phasing (input for `/speckit-tasks`)

1. **Setup**:
   - start from a branch containing 004;
   - solution skeletons, CODEOWNERS;
   - ADRs 0012 – 0014 drafted;
   - CI and `tools/verify.cmd` steps.
2. **Foundation** (blocks every story):
   - contracts: the OpenAPI and AsyncAPI documents moved to `packages/contracts`, the generated
     editor client, drift checks;
   - per-caller credentials in the engine, project-service and gateway (ADR-0014);
   - the images: `sandbox-db`, RabbitMQ, Redis, and the `sandbox-secrets` job;
   - Compose wiring: networks, volumes, hardening; the anchor removed;
   - both services' frames: credential middleware, health, logs, telemetry, `--probe`.
3. **US1 + US2 + US3 slice (P1)**:
   - request flow with ownership;
   - worker execution with teardown;
   - introspection, sanitization and status;
   - the editor panel;
   - the containment check.
4. **US4 (P2)**: quotas, queue backpressure and expiry.
5. **US5 (P2)**: history and retention.
6. **US6 (P3)**: cancel.
7. **Polish**:
   - perf (SC-001) and burst (SC-006);
   - the sanitization scan (SC-007);
   - documentation;
   - security review;
   - quickstart run;
   - ADR acceptance.

## Complexity Tracking

| Addition | Why needed | Simpler alternative rejected because |
|---|---|---|
| RabbitMQ (new broker) | Queueing with broker-verified sender identity, confirms, bounded length and dead-lettering (FR-032, FR-042) | Redis Streams: no verified sender, so the worker would also need Redis access, putting state next to the executor |
| Redis (new store) | Atomic quota checks and TTL expiry (FR-030 – FR-032, FR-024) | A PostgreSQL database: needs a migrator and a sweeper, and has no atomic sliding window |
| `sandbox-db` server | Fresh database per run without the Docker socket (FR-010, FR-014) | A container per run needs the socket (IV.5) |
| 3 new networks | Keep the executor off `internal`; give Redis and telemetry their own paths (FR-015, FR-041) | Fewer networks would put the worker next to application services or state |
| Second collector instance | The worker's telemetry (VII.3) without a path to a component on `internal` (FR-041) | Sending to the application's collector would make the collector a bridge to `internal` |
| Code generation for .NET clients and messages | III.4 forbids hand-written clients | Hand-written classes checked by contract tests still violate III.4 |
| Per-caller credentials | Zero trust with two callers per service (IV.1) | Shared tokens hide which service called |
