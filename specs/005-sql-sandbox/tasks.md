# Tasks: Safe SQL Sandbox (MVP 2)

**Input**: Design documents from `specs/005-sql-sandbox/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: required. Constitution V.1 (test-first domain logic), V.4 (contract tests), V.5 (an e2e
test per journey) and V.6 (negative security tests). Within each story, write the tests first and
confirm they fail before implementing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: the user story of [spec.md](spec.md) the task serves (US1 – US6)

## Path conventions

- `OR` = `services/sandbox-orchestrator`
- `WK` = `services/sandbox-worker`
- `PS` = `services/project-service`
- `EN` = `services/schema-engine`
- `GW` = `services/api-gateway`
- `WEB` = `apps/web`
- `CT` = `packages/contracts`

---

## Phase 1: Setup (shared infrastructure)

- [X] T001 (FR-002, FR-003) Confirm the branch contains feature 004 (merged in PR #8, `4ecd74c`)
  and that `tools\verify.cmd` passes before changing anything. Check 004's open Phase 10 tasks
  (T093 check 8, T094 CI images and isolation suite). If they are still open, T008 and T024 also
  cover them for the 004 services (plan: Dependency on feature 004).
- [X] T002 (FR-040) Create the solution skeleton `OR/SandboxOrchestrator.slnx` with projects
  `src/SandboxOrchestrator.{Domain,Application,Infrastructure,Api}` and
  `tests/SandboxOrchestrator.{UnitTests,IntegrationTests,ContractTests}`. Lay it out like
  `services/project-service`:
  - a `Directory.Build.props` and a `Directory.Packages.props` that import
    `../dotnet/Directory.Build.props` and `../dotnet/Directory.Packages.props` (nullable, analyzers
    as errors, central versions);
  - its own `global.json` (SDK 10, Microsoft.Testing.Platform) and `dotnet-tools.json`;
  - a `Dockerfile` and a `README.md`;
  - it runs through `tools\dotnet-svc.cmd sandbox-orchestrator "…"`.

  Dependencies point inward only (VI.2).
- [X] T003 [P] (FR-040) Create the solution skeleton `WK/SandboxWorker.slnx` with projects
  `src/SandboxWorker.{Domain,Application,Infrastructure,Host}` and
  `tests/SandboxWorker.{UnitTests,IntegrationTests,ContractTests}`, the same build settings as T002.
- [X] T004 [P] (FR-010, FR-018, FR-030) Add `RabbitMQ.Client` 7, `StackExchange.Redis` 2, `Npgsql` and the Kiota runtime bundle (`Microsoft.Kiota.Bundle`, for the generated clients of T010) to
  `services/dotnet/Directory.Packages.props` (shared central versions), plus Testcontainers RabbitMQ
  and Redis modules. Each service restores with `--locked-mode`, as the 004 services do in CI.
- [X] T005 [P] (FR-040) Add CODEOWNERS entries (`@omdhamane`) for `/services/sandbox-orchestrator/`,
  `/services/sandbox-worker/`, `/infra/sandbox-db/`, `/infra/rabbitmq/`, `/infra/redis/`,
  `/infra/sandbox-secrets/`, `/packages/contracts/asyncapi/` in `CODEOWNERS`.
- [X] T006 [P] (FR-043) Commit ADR drafts `docs/adr/0012-sandbox-threat-model-and-isolation.md`,
  `0013-rabbitmq-and-redis-for-the-sandbox.md` and `0014-per-caller-service-credentials.md` with
  status Proposed (I.4, IX.1). They are already written; check their links to this feature.
- [X] T007 (FR-045, SC-002) Add steps to `tools/verify.cmd`:
  - fast mode: `orchestrator-format`, `orchestrator-test` (with `--max-parallel-test-modules 1`),
    `orchestrator-coverage` (80 % lines on Domain + Application), `worker-format`, `worker-test`,
    `worker-coverage`;
  - full mode: `verify-sandbox` after `verify-isolation`;
  - in the full-mode block that raises the per-client test limits for the whole run, also set
    `SF_SANDBOX_RATE_LIMIT_PER_MINUTE=1000`. Clear it with the others before `compose-defaults`, and
    recreate `sandbox-orchestrator` there too (compose-stack §5).
- [X] T008 (FR-045, SC-002, SC-003) Extend `.github/workflows/ci.yml`:
  - the `dotnet` matrix gains `sandbox-orchestrator` and `sandbox-worker`;
  - the container job builds and Trivy-scans the 5 new images (`sandbox-orchestrator`,
    `sandbox-worker`, `sandbox-db`, and the pinned `rabbitmq` and `redis`) and runs
    `verify-sandbox.mjs`;
  - add `SF_SANDBOX_RATE_LIMIT_PER_MINUTE: "1000"` to the container job's job-level `env`, next to
    the three 004 limits. It must not be on a single step: verify-stack's
    `docker compose up -d --wait <service>` recreates dependencies whose settings differ, which is
    why `df6a07f` failed and `a87d679` fixed it (compose-stack §5);
  - the "Restore the default limits and check them" step also clears it, recreates
    `sandbox-orchestrator`, and `verify-stack.mjs --limits` checks the sandbox defaults;
  - `.github/dependabot.yml` gets docker digests for `rabbitmq`, `redis` and the new base images.
- [X] T009 [P] (FR-045) Add `verify-sandbox-result.txt` to `.gitignore`.

---

## Phase 2: Foundational (blocking prerequisites)

**⚠️ No user-story work starts before this phase is complete.**

### Contracts

- [X] T010 (FR-001, FR-020) Move `specs/005-sql-sandbox/contracts/sandbox.v1.yaml` to
  `CT/openapi/sandbox.v1.yaml`. Generate the editor client `WEB/src/lib/api/generated/sandbox.ts`
  in `CT/scripts/generate.ts`. Also generate the orchestrator's C# clients with Kiota (pinned
  `Microsoft.OpenApi.Kiota` dotnet tool in `CT/dotnet-tools.json`):
  - `CT/generated/dotnet/ProjectsClient/` from `projects.v1.yaml` (only the two read operations
    the orchestrator may call, selected with `--include-path`);
  - `CT/generated/dotnet/SchemaEngineClient/` from `schema-engine.v1.yaml` (`generateSql` only).

  The orchestrator references them as project references from `packages/contracts` (II.3 allows
  generated clients). `contracts:check` regenerates all three and fails on any diff (III.4).
- [X] T011 (FR-018, FR-042) Move `contracts/sandbox-events.v1.yaml` to `CT/asyncapi/sandbox.v1.yaml`, with one JSON
  Schema 2020-12 file per message in `CT/asyncapi/schemas/` (`envelope.json`, `run-requested.json`,
  `run-started.json`, `run-finished.json`, `run-cancel-requested.json`). The envelope requires
  `eventId, eventType, eventVersion, occurredAt, correlationId, projectId, idempotencyKey` (III.5).
  Add a `contracts:check` step that validates the AsyncAPI document and that its message payloads
  `$ref` these schemas. Generate the C# message types from these schemas with NJsonSchema (pinned
  `NJsonSchema.CodeGeneration.CSharp` via a small generator in `CT/scripts/generate-messages/`) into
  `CT/generated/dotnet/SandboxMessages/`, used by both the orchestrator and the worker. The
  generated types are the only message classes; `contracts:check` regenerates them and fails on any
  diff (III.4).
- [X] T012 [P] Add golden result fixtures `CT/fixtures/sandbox/v1/<name>.result.json`, one per 003
  golden script in `CT/fixtures/sql/v1/valid/`, in the `RunResult` shape of `sandbox.v1.yaml`.
  They are produced by the worker integration test (T046) on first run and reviewed by hand. Add
  `CT/fixtures/sandbox/v1/failing/*.sql`: a type error, a missing referenced table and a duplicate
  name, each with its expected SQLSTATE.

### Per-caller service credentials (ADR-0014, FR-042)

- [X] T013 (FR-042) Extend `EN/tests/security/test_identity.py`:
  - the engine writes `gateway/token` and `orchestrator/token` under the directory of
    `SF_IDENTITY_FILE` (default `/run/sf-identity/`), each mode 0400;
  - it accepts `Authorization: Bearer <token>` for both callers;
  - a swapped, missing or empty token gets 401;
  - logs name the caller.
- [X] T014 (FR-042) Implement per-caller tokens in `EN/src/schema_engine/identity.py` (`write_token`
  becomes one file per caller) and `EN/src/schema_engine/api/auth.py` (constant-time check against
  each caller's token, the caller's name in the request log). Passes T013.
- [X] T015 [P] (FR-042) Write tests in `PS/tests/ProjectService.IntegrationTests/CallerCredentialTests.cs`
  (header `X-SF-Service-Token`, files `<caller>/token` under the directory of
  `SF_SERVICE_TOKEN_FILE`, default `/run/sf-service/`):
  - `gateway` and `orchestrator` tokens are both accepted on reads;
  - `orchestrator` gets 403 `CALLER_NOT_ALLOWED` on every write (POST/PATCH);
  - a swapped token gets 401.
- [X] T016 (FR-042) Implement per-caller credentials in project-service
  (`PS/src/ProjectService.Api/Hosting/ServiceCredential.cs` and the endpoint filter). Passes T015.
- [X] T017 [P] (FR-042) Add the orchestrator upstream to the gateway in `GW/src/index.ts`:
  `SF_SANDBOX_URL` (`http://sandbox-orchestrator:8080`), `SF_SANDBOX_TOKEN_FILE`
  (`/run/sf-sandbox-orchestrator/token`) and `SF_SANDBOX_RATE_LIMIT_PER_MINUTE` (default 30),
  through the existing `upstreamProxy.ts`, with tests in `GW/tests/`. The existing token paths
  (`SF_IDENTITY_FILE`, `SF_IDENTITY_TOKEN_FILE`, `SF_PROJECT_TOKEN_FILE`) don't change, because
  T018 mounts the gateway's subpath at those paths.
- [X] T018 (FR-042) Update `compose.yaml` for the per-caller subpaths, using `volume.subpath` mounts
  as the 004 database credentials do:
  - `service-identity` (engine): the gateway mounts `gateway` at `/run/sf-identity`, the
    orchestrator mounts `orchestrator` at `/run/sf-schema-engine`;
  - `project-service-credential`: the gateway mounts `gateway` at `/run/sf-project-service`, the
    orchestrator mounts `orchestrator` at `/run/sf-project-service`;
  - the new `sandbox-orchestrator-credential`: the gateway mounts `gateway` at
    `/run/sf-sandbox-orchestrator`;
  - every caller mount is read-only, and all these services run as 10001:10001.
  - a subpath must exist when its mount is created, so each callee creates its `<caller>/`
    directories before it reports healthy, and every caller keeps its `depends_on: service_healthy`
    on the callee (it already does for the gateway);

  Extend verify-stack check 3 (compose-stack §3.3) in `infra/compose/verify-mvp2.mjs` or a new
  `verify-sandbox-stack.mjs` module called by `verify-stack.mjs`.

### Infrastructure images and Compose wiring

- [X] T019 (FR-010, FR-011, FR-017) Create `infra/sandbox-db/`:
  - **Dockerfile**: from the pinned `postgres:17-alpine`; it deletes every extension control and
    SQL file under `share/postgresql/extension/` except `plpgsql*` (research R3).
  - **`sf-entrypoint.sh`**: per start it runs `initdb` into the `tmpfs` data directory, generates
    the `sandbox_admin` password into `/run/sf-sandbox-db/admin` (0440, group shared with the
    worker), and creates `sandbox_admin` as `LOGIN CREATEDB CREATEROLE NOSUPERUSER IN ROLE
    pg_signal_backend`. It revokes `CONNECT` on `postgres` and `template1` from `PUBLIC`.
  - **`postgresql.conf`**: `max_connections = 12`, `listen_addresses = '*'` (the container has
    only the `sandbox` network), `password_encryption = scram-sha-256`, `log_min_messages =
    warning`, no `shared_preload_libraries`.
  - **`pg_hba.conf`**: `host all all samenet scram-sha-256`; nothing else.
- [X] T020 [P] (FR-018, FR-032, FR-042) Create `infra/rabbitmq/rabbitmq.conf` (no management, no guest user,
  `loopback_users` default, `definitions` file loaded at boot) and
  `infra/rabbitmq/definitions.template.json`:
  - the exchange `sandbox` (topic) and the fanout `sandbox.control`;
  - quorum queue `sandbox.runs` with `x-max-length 50`, `x-overflow reject-publish`,
    `x-message-ttl 300000` and dead-letter to `sandbox.runs.expired`;
  - queues `sandbox.runs.expired` and `sandbox.events`;
  - users `orchestrator` and `worker` with the least-privilege permissions of research R6, and
    password hashes as placeholders.
- [X] T021 [P] (FR-024, FR-030 – FR-032) Create `infra/redis/redis.conf` and `infra/redis/users.acl.template`:
  - `redis.conf`: `save ""`, `appendonly no`, `maxmemory 256mb`, `maxmemory-policy noeviction`,
    `protected-mode yes`;
  - the ACL: `user default off`, and `user orchestrator on >PLACEHOLDER ~sbx:* +@all -@dangerous
    +eval +evalsha +script|load`.
- [X] T022 (FR-042) Implement the one-shot job `sandbox-secrets` as `OR/src/SandboxOrchestrator.Api`
  command `--render-secrets` (per research R8). It writes random passwords to
  `sandbox-queue-credentials/{orchestrator,worker}` and `sandbox-state-credentials/orchestrator`
  (0400, owned by the reader). It renders `definitions.json` (RabbitMQ SHA-256 password hashes) and
  `users.acl` into their config volumes. It is idempotent per start and prints no secret. Tests are
  in `OR/tests/SandboxOrchestrator.UnitTests/Secrets/RenderSecretsTests.cs`.
- [X] T023 (FR-014, FR-015, FR-041, FR-043) Wire `compose.yaml` per [contracts/compose-stack.md](contracts/compose-stack.md) §1 –
  §2:
  - the services `sandbox-secrets`, `rabbitmq`, `redis`, `sandbox-db`, `sandbox-worker` and
    `sandbox-orchestrator`, with the hardening anchor, users, limits, `tmpfs`, health checks and
    start order;
  - networks `sandbox-queue`, `sandbox-state` and `sandbox-telemetry` (all `internal: true`);
  - fixed IPAM subnets for `sandbox-queue` and `sandbox-state` (used by the orchestrator's listener
    rule, FR-041);
  - a second collector instance `sandbox-otel-collector` (the existing image and debug-only config)
    on `sandbox-telemetry` only; the existing collector and the gateway join nothing new;
  - remove `sandbox-anchor`;
  - set `SF_SANDBOX_MODE=local` for the orchestrator (ADR-0012).

  Update the network comment block in `compose.yaml`.
- [X] T024 (FR-014, FR-015, FR-041) Extend `verify-stack.mjs` (via a module `infra/compose/verify-sandbox-stack.mjs`) with
  compose-stack §3 checks 1, 2, 4, 5 and 6: hardening, reachability with positive controls
  (including: the worker cannot connect to `sandbox-orchestrator:8080` on `sandbox-queue`, while
  the gateway can on `internal`), broker identity, health and logs, and secrets.

### Service frames

- [X] T025 Implement the orchestrator frame in `OR/src/SandboxOrchestrator.Api/Hosting/`:
  - per-caller service-credential middleware (accepts `gateway`); error envelope; `/health/live`
    and `/health/ready` (Redis, RabbitMQ, JWKS file);
  - JSON logging with `correlationId` and redaction, and OpenTelemetry (VII);
  - `--probe ready|live`;
  - the startup guard that refuses to start unless `SF_SANDBOX_MODE=local` (FR-043, ADR-0012);
  - the listener rule of FR-041: Kestrel listens on `127.0.0.1` (probes) and on each local address
    outside the `sandbox-queue` and `sandbox-state` subnets (`SF_SANDBOX_QUEUE_SUBNET`,
    `SF_SANDBOX_STATE_SUBNET`); startup fails if no such address exists.

  Tests are in `OR/tests/SandboxOrchestrator.IntegrationTests/HostingTests.cs`.
- [X] T026 [P] (FR-040) Implement the worker frame in `WK/src/SandboxWorker.Host/`:
  - generic host; `/health/live` and `/health/ready` on 8080 (RabbitMQ connection, `sandbox-db`
    reachable as `sandbox_admin`);
  - `--probe ready|live`;
  - JSON logs and OpenTelemetry exported to `sandbox-otel-collector` over `sandbox-telemetry`
    (never to the application's collector).

  Tests are in `WK/tests/SandboxWorker.IntegrationTests/HostingTests.cs`.
- [X] T027 [P] (FR-002) Implement user-token verification in the orchestrator
  (`OR/src/SandboxOrchestrator.Infrastructure/Auth/JwksTokenVerifier.cs`), mirroring
  project-service: ES256 only, JWKS file, `iss`/`aud`/`exp` with 30 s skew. Tests in
  `OR/tests/SandboxOrchestrator.UnitTests/Auth/` cover `alg:none`, HS256, an unknown `kid`, a
  wrong `aud` and an expired token → `NOT_SIGNED_IN` / `TOKEN_EXPIRED`.
- [X] T028 [P] (FR-018, FR-042) Write and implement the messaging adapters around the generated message
  types of T011 (no hand-written message classes, III.4).
  `OR/src/SandboxOrchestrator.Infrastructure/Messaging/` and
  `WK/src/SandboxWorker.Infrastructure/Messaging/` each:
  - serialize and deserialize the generated `CT/generated/dotnet/SandboxMessages/` types;
  - validate every received message against `CT/asyncapi/schemas/*.json`;
  - check the AMQP `user-id`.

  Contract tests are in `OR/tests/SandboxOrchestrator.ContractTests/MessageSchemaTests.cs` and
  `WK/tests/SandboxWorker.ContractTests/MessageSchemaTests.cs`.
- [X] T029 (FR-001, FR-002, FR-042) Add gateway routes in `GW/src/routes.ts`:
  - `POST|GET /api/v1/projects/:projectId/sandbox-runs` and `GET
    /api/v1/projects/:projectId/sandbox-runs/:runId{,/script}`, `POST …/:runId/cancel` → the
    orchestrator;
  - user token required, `Origin` check, a per-client limit of 30 POST `sandbox-runs` per minute,
    1 KiB body limit;
  - while the orchestrator is unreachable: 503 `SERVICE_UNAVAILABLE`, or 504 `UPSTREAM_TIMEOUT`
    (the gateway's generic codes, as for the 004 services).

  Tests are in `GW/tests/routes.test.ts` (no business logic, II.4).

**Checkpoint**: the stack starts with every new service healthy; verify-stack passes; contracts
check passes.

---

## Phase 3: User Story 1 — Run a saved project's SQL and see what PostgreSQL built (Priority: P1) 🎯 MVP

**Goal**: a signed-in user runs the latest saved revision and sees the status, log, script and
result.

**Independent test**: a saved project with two related tables runs to Succeeded, and its result
lists both tables, columns, PK, FK with actions and index, with the script's names
([spec.md](spec.md) US1).

### Tests for User Story 1

- [X] T030 [P] [US1] Write unit tests `OR/tests/SandboxOrchestrator.UnitTests/Domain/RunTests.cs`
  for the status transitions of [data-model.md §3](data-model.md):
  - `queued → running → succeeded | failed | timedOut | cancelled`, and `queued → failed
    (QUEUE_EXPIRED)`;
  - final states are final, and a duplicate event changes nothing;
  - `expiresAt` = `finishedAt` + 24 h.
- [X] T031 [P] [US1] Write unit tests `WK/tests/SandboxWorker.UnitTests/Domain/SanitizerTests.cs`
  per [contracts/execution.md §5](contracts/execution.md):
  - kept and dropped fields;
  - `run_<n>` → `run`, `sandbox_admin`/`postgres` → `admin`;
  - IPv4, IPv6, `host:port`, the stack's service names and absolute paths redacted;
  - version strings → "PostgreSQL 17";
  - the 200-entry and 64 KiB truncation with its note.

  The corpus is real PostgreSQL 17 error texts plus crafted ones (SC-007).
- [X] T032 [P] [US1] Write unit tests
  `WK/tests/SandboxWorker.UnitTests/Domain/ErrorPositionTests.cs`: `position` → line and column in
  UTF-8 code points, for multi-byte names, CRLF and LF scripts, and position 0/absent.
- [X] T033 [P] [US1] Write unit tests
  `WK/tests/SandboxWorker.UnitTests/Domain/IntrospectionOrderingTests.cs`:
  - order by table name, then column position, then constraint and index names (byte order);
  - FK actions mapped from `a`, `r`, `c`, `n`, `d`;
  - identity `a` → `always`, `d` → `byDefault`.
- [X] T034 [P] [US1] Write unit tests `WK/tests/SandboxWorker.UnitTests/Domain/DeadlineTests.cs`:
  - cancel at 30 s, terminate at 32 s;
  - outcome `timedOut`/`TIME_LIMIT`;
  - a cancel request uses the same sequence with outcome `cancelled`.
- [X] T035 [P] [US1] Write integration tests
  `OR/tests/SandboxOrchestrator.IntegrationTests/RequestRunTests.cs` with Testcontainers Redis and
  RabbitMQ, and fakes for project-service and the engine:
  - 202 with `Run` and `Location`;
  - the published `RunRequested` carries the engine's script byte-for-byte and its SHA-256, with
    `user-id` `orchestrator`;
  - project-service was called with the user's token and the orchestrator credential;
  - `revision: null` uses the latest; an unknown revision gives 404 `REVISION_NOT_FOUND`;
  - an archived project gives 409 `PROJECT_ARCHIVED`;
  - an engine 422 gives 422 `MODEL_INVALID` with issues, and nothing is published;
  - an unreachable dependency gives 503 `SANDBOX_UNAVAILABLE`.
- [X] T036 [P] [US1] Write integration tests
  `OR/tests/SandboxOrchestrator.IntegrationTests/RunEventsTests.cs`:
  - `RunStarted` / `RunFinished` events update the run, log and result;
  - an event whose `user-id` ≠ `worker` is rejected;
  - a schema-invalid or oversized (> 2 MiB result, > 64 KiB log) event is rejected and logged;
  - the second-pass scan of stored text redacts an address the worker missed;
  - `GET …/{runId}` returns `RunDetail` with `result` only for `succeeded`;
  - `GET …/script` returns the exact script; an `ETag`/`If-None-Match` match gives 304.
- [X] T037 [P] [US1] Write integration tests
  `WK/tests/SandboxWorker.IntegrationTests/ExecuteRunTests.cs` with the `sandbox-db` image (built
  from `infra/sandbox-db`) and Testcontainers RabbitMQ:
  - each 003 golden script gives `succeeded` with a result equal to its
    `CT/fixtures/sandbox/v1/*.result.json`;
  - each failing fixture gives `failed`/`SQL_ERROR` with its SQLSTATE and line;
  - `pg_sleep(60)` gives `timedOut` at 30 ± 3 s;
  - after every case, no `run_%` database or role remains.
- [X] T038 [P] [US1] Write contract tests
  `OR/tests/SandboxOrchestrator.ContractTests/SandboxApiContractTests.cs` that validate every
  response of T035 – T036 against `CT/openapi/sandbox.v1.yaml`.
- [X] T039 [P] [US1] Write editor unit tests `WEB/tests/unit/app/sandbox/runStore.test.ts` with fake
  timers:
  - polling every 1 s with `If-None-Match` while unfinished;
  - it stops on a final status, a closed panel or a hidden tab, and resumes when visible;
  - status announcements happen once per change.
- [X] T040 [P] [US1] Write component tests `WEB/tests/component/sandbox/SandboxPanel.test.tsx` per
  [contracts/editor-ui.md §2](contracts/editor-ui.md):
  - badge text per status, from the tested token classes;
  - the Result tab's tables with `caption` and `th scope="col"`, and the empty-result text;
  - log entries with the line link to the Script tab, and the truncation note;
  - the Script tab's copy button and its "Copied" message;
  - error dialogs for `MODEL_INVALID`, `SANDBOX_UNAVAILABLE` and `PROJECT_ARCHIVED`;
  - the dirty-project dialog: "Save and run" focused first, "Run saved revision", "Cancel";
  - Escape returns focus to the opener.
- [X] T041 [US1] Write the e2e test `WEB/tests/e2e/mvp2-sandbox-us1.spec.ts` (`@stack`), with axe
  on each tab and status (SC-009):
  - two related tables → Succeeded with the expected objects;
  - a revision with an error (FR-004) is refused, and nothing is queued;
  - a dirty project → "Save and run" runs the new revision;
  - the Script tab equals the Generate SQL output.

### Implementation for User Story 1

- [X] T042 [US1] Implement `OR/src/SandboxOrchestrator.Domain/` (`Run`, `RunStatus`,
  `FailureCode`, transitions, `RunLimits` with defaults "30 s", "2 at once", "1 unfinished per
  user", "20 per hour", "50 waiting", "24 h", "64 KiB") to pass T030.
- [X] T043 [US1] Implement the orchestrator's Redis store
  (`OR/src/SandboxOrchestrator.Infrastructure/Store/RedisRunStore.cs`, Lua `apply_transition.lua`)
  with the keys and TTLs of [data-model.md §5](data-model.md): `sbx:run:{id}` and its `:script`,
  `:log` and `:result`; `sbx:project:{ownerId}:{projectId}`; `sbx:tomb:{id}`. Transitions are a
  compare-and-set on `status`.
- [X] T044 [US1] Implement the adapters around the generated Kiota clients of T010 (no hand-written
  HTTP clients, III.4) in
  `OR/src/SandboxOrchestrator.Infrastructure/Upstream/{ProjectsGateway,EngineGateway}.cs`:
  - the user's `Authorization` and the orchestrator's per-caller token;
  - a 5 s timeout each;
  - the revision document read as a raw stream and passed to the engine unchanged; the script is
    the engine's `sql` field;
  - 404 → `PROJECT_NOT_FOUND` / `REVISION_NOT_FOUND`, an engine 422 → issues.
- [X] T045 [US1] Implement the use cases `RequestRun` (research R9 steps 2 – 7, without quotas;
  quotas come in US4), `ApplyWorkerEvent`, `GetRun` and `GetScript` in
  `OR/src/SandboxOrchestrator.Application/`. Implement the endpoints in
  `OR/src/SandboxOrchestrator.Api/Endpoints/SandboxRunEndpoints.cs`:
  - body: an object with at most `revision`;
  - `Cache-Control: no-store`, and `ETag` per [contracts/api.md §4](contracts/api.md);
  - the publisher with confirms, and the events consumer.

  Passes T035, T036 and T038.
- [X] T046 [US1] Implement the worker Domain (`Sanitizer`, `ErrorPosition`, `IntrospectionResult`
  ordering, `Deadline`) in `WK/src/SandboxWorker.Domain/` to pass T031 – T034.
- [X] T047 [US1] Implement the worker's provisioning, execution and introspection
  (`WK/src/SandboxWorker.Infrastructure/Database/{Provisioner,Executor,Catalog}.cs`) exactly as in
  [contracts/execution.md §2 – §4](contracts/execution.md):
  - role and database statements, and identifiers generated from the run ID;
  - a 32-byte random password held in memory only;
  - the simple query protocol;
  - the deadline;
  - size guard: "256 MiB";
  - result cap: "2 MiB".
- [X] T048 [US1] Implement `ExecuteRun` in `WK/src/SandboxWorker.Application/` and the job
  consumer (two slots, prefetch 1 each, manual ack after the confirmed `RunFinished`), with these
  steps:
  1. accept checks (execution.md §1);
  2. `RunStarted`;
  3. execute, introspect and sanitize;
  4. teardown in `finally` (§6);
  5. `RunFinished`, then ack.

  Passes T037, and records the golden result fixtures (T012).
- [X] T049 [US1] Implement the editor in `WEB/src/app/sandbox/` and `WEB/src/components/sandbox/`:
  - `sandboxApi.ts` (generated client wrapper) and `runStore.ts` (polling);
  - `registerSandboxCommands.ts` (`sandbox.run`, enabled for a server project that is not
    archived);
  - `SandboxPanel.tsx` with the Result, Log and Script tabs;
  - the dirty-project dialog;
  - the header button next to History, and the File menu item.

  Design tokens only. Passes T039 – T041.
- [X] T050 [US1] Document environment variables, the `--probe` and `--render-secrets` commands,
  and the tests in `OR/README.md` and `WK/README.md` (VII.4).

**Checkpoint**: US1 passes in `e2e:container`; a run executes end to end and leaves nothing behind.

---

## Phase 4: User Story 2 — Only SchemaForge-generated SQL from your own saved project is run (Priority: P1)

**Goal**: no SQL from the client is ever executed; other users' projects and runs are unreachable.

**Independent test**: requests carrying SQL, another user's project, an unknown revision or an
invalid revision are all refused, and nothing is queued (spec US2).

### Tests for User Story 2

- [X] T051 [P] [US2] Write request-fuzzing contract tests
  `OR/tests/SandboxOrchestrator.ContractTests/RequestFuzzingTests.cs` (SC-005). Bodies with `sql`,
  `script`, `document`, `query`, nested objects, a duplicate `revision` key, strings, negative and
  huge numbers, > 1 KiB, a wrong content type and query-string `sql=` all give 422/413/415, with 0
  messages published and 0 upstream calls.
- [X] T052 [P] [US2] Write integration tests
  `OR/tests/SandboxOrchestrator.IntegrationTests/CrossUserTests.cs` (FR-002, SC-004). User B
  requests a run of A's project, lists its runs, and gets, gets the script of, and cancels A's run.
  B also calls each with a random and a malformed ID. Every answer to B is identical to the
  unknown-ID answer apart from `correlationId`. Nothing is queued, and A's run is unchanged. A log
  line `sandbox_access_refused` is written.
- [X] T053 [P] [US2] Write worker integration tests
  `WK/tests/SandboxWorker.IntegrationTests/ForgedJobTests.cs` (FR-005). These jobs are not executed
  and leave no database:
  - a job published with `user-id` `worker`;
  - a job with a wrong `scriptSha256` (failed/`SCRIPT_MISMATCH`);
  - a job missing envelope fields;
  - a job whose `runId` isn't a UUID.
- [X] T054 [US2] Extend `infra/compose/verify-isolation.mjs` with the five sandbox operations of
  [contracts/api.md](contracts/api.md) for B against A's project and run. The pass condition is the
  same as 004 §4. Add an e2e case to `WEB/tests/e2e/mvp2-sandbox-us2.spec.ts` (`@stack`): B
  opening A's run link sees "Run not found".

### Implementation for User Story 2

- [X] T055 [US2] Harden the request path to pass T051 – T052:
  - strict body binding (unknown property → 422 `VALIDATION_FAILED`; duplicate keys refused);
  - run lookups keyed by `ownerId` + `projectId`, with an identical 404 `RUN_NOT_FOUND`;
  - `GET …/sandbox-runs` first checks the project at project-service (api.md §3);
  - the `sandbox_access_refused` log.

  Files: `OR/src/SandboxOrchestrator.Api/Endpoints/SandboxRunEndpoints.cs`,
  `OR/src/SandboxOrchestrator.Application/`.
- [X] T056 [US2] Implement the worker's accept checks (execution.md §1) in
  `WK/src/SandboxWorker.Application/AcceptJob.cs`, and the `sandbox_message_refused` log. Passes
  T053.

**Checkpoint**: the isolation suite passes with the sandbox operations included.

---

## Phase 5: User Story 3 — A run is contained and always cleaned up (Priority: P1)

**Goal**: probes for network, files, programs, privileges, other runs and resources are all
stopped; nothing remains after any outcome.

**Independent test**: `node infra/compose/verify-sandbox.mjs` passes, with a positive control for
every negative result (spec US3).

### Tests for User Story 3

- [X] T057 [P] [US3] Write worker integration tests
  `WK/tests/SandboxWorker.IntegrationTests/PrivilegeTests.cs`. Probes P1 – P6 of
  [contracts/compose-stack.md §4](contracts/compose-stack.md) run against the `sandbox-db` image as
  a run role and give `42501` or "not available". The positive controls run as superuser in the
  same throwaway container.
- [X] T058 [P] [US3] Write worker integration tests
  `WK/tests/SandboxWorker.IntegrationTests/LimitTests.cs`: P7 – P11 give `timedOut`, `DISK_LIMIT`,
  `SIZE_LIMIT`, and `MEMORY_LIMIT` or `SQL_ERROR`. A concurrent second run of a golden script
  still succeeds (except under P10, where the documented failure is allowed).
- [X] T059 [P] [US3] Write worker integration tests
  `WK/tests/SandboxWorker.IntegrationTests/TeardownTests.cs`:
  - teardown after each outcome;
  - a redelivered job gives `WORKER_STOPPED` without execution;
  - a duplicate delivery (database exists) is acked without execution (FR-018);
  - the sweeper drops leftovers within one interval (FR-016: "within 5 minutes").
- [X] T060 [US3] Write `infra/compose/verify-sandbox.mjs` per compose-stack §4 (probes P1 – P11,
  network N1 – N4, teardown T1 – T2, and `--burst`), writing `verify-sandbox-result.txt`. It exits 1
  on any FAIL or missing positive control.

### Implementation for User Story 3

- [X] T061 [US3] Implement `--containment-probe` in `WK/src/SandboxWorker.Host/ContainmentProbe.cs`:
  - fixed probe scripts compiled into the image (no input accepted);
  - provisioning through the real `Provisioner`;
  - a JSON report;
  - `--probe connect <host:port>` for N4.
- [X] T062 [US3] Implement the sweeper (`WK/src/SandboxWorker.Application/Sweep.cs`, at start and
  every 60 s) and the retried teardown with the `sandbox_teardown_failed` log, to pass T059.
- [X] T063 [US3] Map limit failures to codes (execution.md §3) in
  `WK/src/SandboxWorker.Infrastructure/Database/Executor.cs` to pass T058.
- [X] T064 [US3] Run `verify-sandbox.mjs` against the stack and fix what fails. Record the result
  table in `specs/005-sql-sandbox/checklists/quickstart-run.md` (V.8).

**Checkpoint**: containment passes with 0 escapes (SC-002); 100 runs leave 0 objects (SC-003).

### As built (Phases 1 – 5)

Where the implementation differs from the task text above:

- **Packages (T004)**: StackExchange.Redis 3.x (3.4.31), not 2; Npgsql 10.0.3, RabbitMQ.Client 7.2.2,
  Microsoft.Kiota.Bundle 2.1.6. Central versions changed the 004 services' lock files (Npgsql is
  "CentralTransitive").
- **Message types (T011, T028)**: a small C# emitter in `CT/scripts/generate.ts`
  (`generated/dotnet/SandboxMessages/SandboxMessages.g.cs`), not NJsonSchema. The envelope is inline
  in each message schema; jobs and results use separate exchanges (`sandbox.jobs`,
  `sandbox.results`). Kiota runs on a derived copy of the OpenAPI files (relative `$ref`s fail on
  Windows). JSON Schema `format` is enforced (`RequireFormatValidation`), so a non-UUID `runId` is
  refused by the schema.
- **Contracts (T010, T038)**: `RunDetail` = `RunFields` + log/result, closed with
  `unevaluatedProperties` (the first draft's `allOf` of a closed `Run` matched nothing); the detail
  documents `ETag` and 304; LogEntry fields and `references` allow `null` (the worker sends explicit
  nulls); the list documents 503, and every 503 carries `Retry-After`.
- **Per-caller credentials (T013 – T018)**: identity-service also writes per-caller tokens; the
  gateway mounts a callee's whole volume when it is the only caller.
- **Secrets (T022)**: each password is generated once per volume and reused at later starts (a
  per-start password broke Redis after a second `compose up`); sandbox-db's admin password is new at
  every start.
- **sandbox-db (T019)**: `temp_file_limit` is server-wide (256 MB, SQLSTATE 53400 → `DISK_LIMIT`);
  `sandbox_admin` may connect to all databases (pg_hba); PGDATA is a subdirectory of the tmpfs
  (initdb can't chmod a tmpfs root).
- **Compose (T023)**: RabbitMQ's health check is `rabbitmq-diagnostics check_port_listener 5672`
  with its own timing (`ping` passes before AMQP listens); a second collector config
  (`infra/otel/sandbox.yaml`) for `sandbox-otel-collector`; the worker image creates its
  `/run/sf-sandbox-db` mount point as 70:70.
- **Worker execution (T047, T063)**: statements run one at a time (Npgsql doesn't report the failing
  statement of a batch); GSS encryption is disabled on connections (libgssapi wrote non-JSON log
  lines).
- **Tests in fewer files**: T051 (request fuzzing) and T052 (cross-user) are in
  `OR/tests/SandboxOrchestrator.IntegrationTests/SandboxApiTests.cs`, plus the contract-level
  fuzzing in `SandboxApiContractTests.cs`; T057 – T059 are in
  `WK/tests/SandboxWorker.IntegrationTests/ExecuteRunTests.cs`; the worker's accept checks (T056)
  are `JobConsumer.Accept` in `WK/src/SandboxWorker.Infrastructure/Messaging/RabbitMq.cs`, tested
  by `ForgedJobTests.cs`. A `SCRIPT_MISMATCH` job is a unit test of `ExecuteRun`.
- **Teardown (T062)**: teardown runs in `finally`, 3 attempts 1 s apart, then
  `sandbox_teardown_failed` and the sweeper; RunFinished is published either way, so a run never
  stays "running" (the first version let a teardown error skip RunFinished). The sweeper drops only run databases older than 2 minutes (the creation time is in
  the run's UUIDv7 name) that aren't in flight: T064 found the stack's sweeper dropping the
  containment probe's live runs (another process's runs are never in this worker's in-flight set).
  A leftover is gone within 3 minutes (FR-016: 5).
- **Editor (T049)**: Result, Log and Script tabs, the header button and the File menu item. The
  History tab, Cancel and run links come with US5/US6.
- **T054**: cancelling is US6, so `verify-isolation.mjs` reports it as DEFERRED (shown, not
  passed). The e2e case is "another user can't open the project, so can't run it" (run links
  come with the History tab).
- **T060**: the P7 – P9 positive controls run as a run role (`--containment-probe`), P1 – P4 as
  superuser in a throwaway sandbox-db; `--probe leftovers` reports T1's leftovers. T1 runs 99 real
  runs plus one large-model run with a worker kill; a kill that can't be caught mid-run is INFO.
  Cancelled runs are DEFERRED (US6).

---

## Phase 6: User Story 4 — Fair use: quotas and a busy queue (Priority: P2)

**Goal**: per-user limits and queue backpressure, with clear refusals.

**Independent test**: one user hits each per-user limit, and a full queue refuses everyone (spec
US4).

### Tests for User Story 4

- [X] T065 [P] [US4] Write unit tests
  `OR/tests/SandboxOrchestrator.UnitTests/Domain/QuotaDecisionTests.cs`:
  - mapping of `ok`, `user_active`, `user_hourly <s>` and `busy` to 202, 429 `RUN_QUOTA` ("You
    already have a run in progress" / "You can start another run in N minutes") and 503
    `SANDBOX_BUSY` with `Retry-After`;
  - every queued run counts toward the hour, whatever its outcome (FR-031).
- [X] T066 [P] [US4] Write integration tests
  `OR/tests/SandboxOrchestrator.IntegrationTests/QuotaTests.cs` with Testcontainers Redis and
  RabbitMQ:
  - a second unfinished run is refused;
  - the 21st run in a rolling hour is refused with the correct `Retry-After`;
  - the 51st waiting run is refused for any user;
  - 20 concurrent requests from one user reserve exactly 1 (atomicity);
  - a refusal after reservation (404, 409, 422, 503) releases the slot;
  - quota checks happen before any upstream call (FR-033: "before any document is read or script
    generated");
  - a broker `reject-publish` gives 503 `SANDBOX_BUSY` and releases the slot;
  - a job not started within 5 minutes is dead-lettered and marked failed / `QUEUE_EXPIRED`.
- [X] T067 [P] [US4] Write the e2e test `WEB/tests/e2e/mvp2-sandbox-us4.spec.ts` (`@stack`, test
  limits raised through settings where needed):
  - the second run is refused with the message;
  - "Queued — position N" is shown;
  - axe on the refusal dialog.

### Implementation for User Story 4

- [X] T068 [US4] Implement the Lua scripts `reserve.lua` and `release.lua` in
  `OR/src/SandboxOrchestrator.Infrastructure/Store/` per [data-model.md §4](data-model.md):
  `sbx:user:{ownerId}:active`, `sbx:user:{ownerId}:started` and `sbx:queue:waiting`. The limits
  are read from settings (`SF_SANDBOX_*`, defaults "1", "20", "50"; FR-034).
- [X] T069 [US4] Add the quota step (research R9 step 3) to `RequestRun`. Release the slot on
  every later refusal, on start and on finish. Add the `sandbox.runs.expired` consumer. Compute
  `queuePosition` from `sbx:queue:waiting`. Passes T065 – T067.

**Checkpoint**: the quota and backpressure tests pass; the stack's other features are unaffected.

---

## Phase 7: User Story 5 — Run history that expires (Priority: P2)

**Goal**: the project's recent runs, newest first, deleted after 24 h.

**Independent test**: three runs listed newest first; an expired run says "This run has expired"
(spec US5).

### Tests for User Story 5

- [X] T070 [P] [US5] Write integration tests
  `OR/tests/SandboxOrchestrator.IntegrationTests/HistoryTests.cs`:
  - the list is newest first, at most 100;
  - expired members are trimmed;
  - after the TTL (tests shorten it through settings) `GET` gives 410 `RUN_EXPIRED` to the owner
    and 404 `RUN_NOT_FOUND` to others;
  - an archived project's runs are listed, but a new run gives 409.
- [X] T071 [P] [US5] Write component tests `WEB/tests/component/sandbox/RunHistory.test.tsx`: rows
  with badge, revision and time, "Open", the empty state "No runs in the last 24 hours." and the
  expired state.
- [X] T072 [US5] Write the e2e test `WEB/tests/e2e/mvp2-sandbox-us5.spec.ts` (`@stack`): three runs
  in order, opening an older one, and axe on the History tab.

### Implementation for User Story 5

- [X] T073 [US5] Implement `ListRuns` and the tombstone handling in
  `OR/src/SandboxOrchestrator.Application/` and the store (`sbx:project:*` "25 h, refreshed",
  `sbx:tomb:{id}` "7 days"). Passes T070.
- [X] T074 [US5] Implement the History tab and the `sandbox.history` command in
  `WEB/src/components/sandbox/RunHistory.tsx` and `registerSandboxCommands.ts`. Passes T071 – T072.

**Checkpoint**: history works; expired runs are gone (SC-008).

---

## Phase 8: User Story 6 — Cancel a run (Priority: P3)

**Goal**: the owner cancels a queued or running run; it is cleaned up.

**Independent test**: cancel one queued and one running run; both are Cancelled and leave nothing
(spec US6).

### Tests for User Story 6

- [X] T075 [P] [US6] Write integration tests
  `OR/tests/SandboxOrchestrator.IntegrationTests/CancelTests.cs`:
  - a queued run is cancelled at once and its quota released;
  - `RunCancelRequested` is published;
  - a cancel of a finished run returns it unchanged;
  - a cross-user cancel gives 404.
- [X] T076 [P] [US6] Write worker integration tests
  `WK/tests/SandboxWorker.IntegrationTests/CancelTests.cs`:
  - a running `pg_sleep(20)` stops within "5 seconds" of the cancel, with outcome `cancelled` and
    the database dropped;
  - a cancelled-before-start job is acked without execution.
- [X] T077 [US6] Write the e2e test `WEB/tests/e2e/mvp2-sandbox-us6.spec.ts` (`@stack`): cancel
  while queued and while running, and axe.

### Implementation for User Story 6

- [X] T078 [US6] Implement `CancelRun` in `OR/src/SandboxOrchestrator.Application/` and the
  endpoint, and the control-fanout consumer in the worker
  (`WK/src/SandboxWorker.Application/Cancel.cs`, a cancelled-ID set kept for 10 minutes, cancel
  then terminate). Passes T075 – T076.
- [X] T079 [US6] Add the Cancel button to the panel for queued and running runs
  (`WEB/src/components/sandbox/SandboxPanel.tsx`). Passes T077.

**Checkpoint**: all six stories work independently.

### As built (Phases 6 – 8)

- **Quotas (T068, T069)**: `reserve.lua` also drops active and waiting members whose run record
  has expired (a lost run can't block its user), and holds `sbx:hold:{id}` for 2 minutes while a
  reserved run is being prepared, so concurrent requests can't take that for a lost run. Keys built
  inside Lua are fine for the stack's single Redis, not for Redis Cluster. Retry-After is 30 s for
  an unfinished run, the seconds until the oldest run leaves the hour for the hourly limit, and 60 s
  for a full queue. A quorum queue applies `reject-publish` only once it is over its limit, so the
  Redis waiting limit is the one that holds at 50; the broker limit is the second line.
- **Queue position**: computed from `sbx:queue:waiting` for queued runs; it is part of the ETag, so
  polling sees it change.
- **Expired jobs (T069)**: `ExpiredJobsConsumer` applies dead-lettered jobs (orchestrator `user-id`
  and schema checked) only to runs still queued. The integration test hands a drained job to the
  consumer, as the broker would after 5 minutes; the broker's own dead-lettering is configured in
  `infra/rabbitmq` but not waited for in tests.
- **Tests in fewer files**: T070 and T075 are `HistoryAndCancelTests.cs`; T067 and T077 are one e2e,
  `mvp2-sandbox-us4-us6.spec.ts`, which stops the worker through Compose so a run stays queued. A
  second run is refused, then the queued one is cancelled from History. Cancelling a running run is
  covered by `SandboxWorker.IntegrationTests/CancelTests.cs` (`pg_sleep(20)` stopped within 5 s)
  and the orchestrator's integration tests, because generated scripts finish too fast to catch
  them running in the browser.
- **History (T073, T074)**: the list and tombstones existed from US1; the History tab is in the panel
  (`RunHistory.tsx`), and "Sandbox runs…" opens the panel on it. The expired state is the panel's
  "This run has expired" dialog (tested in `SandboxPanel.test.tsx`).
- **Cancel (T078)**: `CancelRun` publishes on `sandbox.control` first, not mandatory (with no worker
  listening there is nothing to stop); a queued run is then cancelled at once. In the worker,
  `CancelledRuns` keeps cancelled IDs for 10 minutes. Each worker's control queue is durable,
  `sandbox.control.worker-<SF_WORKER_ID>` (default `main`), with a 10-minute message TTL. Jobs are
  taken only after its backlog is read, so a cancel sent while the worker was down still counts.
  The first version used exclusive queues, and a cancel sent while the worker was down was lost.

---

## Phase 9: Polish and cross-cutting concerns

- [X] T080 (SC-001) Add the perf test `WEB/tests/perf/sandbox.perf.spec.ts`: the 100-table /
  1,000-column model from request to shown result, median of 5, under 15 s. Record the numbers.
- [X] T081 (SC-006) Run `verify-sandbox.mjs --burst` and record the queue maximum, refusal latency
  and the 004 budgets in `checklists/quickstart-run.md`.
- [X] T082 (SC-007) Add to `verify-sandbox.mjs` a scan of every stored log and result after the
  containment and e2e runs, for host names, addresses, ports, paths, role names and credentials.
  It must find 0.
- [X] T083 [P] (FR-044, VII.2) Add log redaction tests in both services. Assert that no script,
  document, token, password or email appears in captured logs of the integration tests (the
  owner UUID may appear, as in 004).
- [X] T084 [P] (FR-043; VII.4, X.6) Update `README.md`:
  - the architecture table and run instructions;
  - the sandbox's local-only status with a link to ADR-0012;
  - `.env.example` with the optional `SF_SANDBOX_*` limits and no secrets.
- [X] T085 (FR-002, FR-011, FR-015, FR-023, FR-042; X.4, IV.8) Do the security review against ADR-0012's threat table (T1 – T10) and ASVS
  L2 V1, V4, V5 and V12. Record findings and fixes in
  `specs/005-sql-sandbox/checklists/security-review.md`.
- [X] T086 (SC-001 – SC-009; V.8) Run [quickstart.md](quickstart.md) §2 – §8 and record every result, including
  failures as they happened, in `specs/005-sql-sandbox/checklists/quickstart-run.md`.
- [X] T087 (FR-043; I.4) Ask the project owner to accept ADR-0012, ADR-0013 and ADR-0014. Change their
  status to Accepted only after approval.

---

### As built (Phase 9)

- **T080**: `apps/web/tests/perf/sandbox.perf.spec.ts`, skipped unless `SF_SANDBOX_PERF_BASE_URL` is
  set (as the 003 SQL perf test); results in `checklists/quickstart-run.md`.
- **T081**: `verify-sandbox.mjs --burst` also measures sign-in, save and generate-sql (p95) during the
  burst against the budgets written in the script.
- **T082**: the scan (S1) reads every stored log and result through a throwaway container on
  `sandbox-state`, at the end of the suite and again after the container e2e (`--scan-only`, a new
  step in `tools\verify.cmd` and CI).
- **T087**: the project owner accepted ADR-0012, ADR-0013 and ADR-0014 on 2026-11-12, after the implementation results.

## Dependencies and execution order

### Phase dependencies

- **Setup** (T001 – T009): T001 first; then the rest in parallel.
- **Foundational** (T010 – T029) depends on Setup and blocks every story:
  - T010 – T012 contracts first;
  - then T013 – T018 credentials;
  - T019 – T024 infrastructure, with T023 after T019 – T022;
  - T025 – T029 frames.
- **US1** (T030 – T050) depends on Foundational.
- **US2** (T051 – T056) depends on US1's endpoints (T045) and worker consumer (T048).
- **US3** (T057 – T064) depends on US1's worker (T047 – T048). It can run in parallel with US2.
- **US4** (T065 – T069) depends on US1's `RequestRun` (T045).
- **US5** (T070 – T074) depends on US1's store (T043) and panel (T049).
- **US6** (T075 – T079) depends on US1's worker (T048) and endpoints (T045).
- **Polish** (T080 – T087) depends on all stories.

### Within each story

Tests first and failing, then Domain, Application, Infrastructure, endpoints and the UI.

### Parallel opportunities

- Setup: T002 – T006 and T009 after T001.
- Foundational: T013/T015/T017, T019 – T021, T026 – T028.
- US1: the tests T030 – T040 are all independent files; T042/T046 (the two Domains) in parallel.
- US2 and US3 in parallel after US1; US4, US5 and US6 in parallel after US1.

## Parallel example: User Story 1

```text
# Tests, all at once:
T030 RunTests.cs   T031 SanitizerTests.cs   T032 ErrorPositionTests.cs   T033 IntrospectionOrderingTests.cs
T034 DeadlineTests.cs   T035 RequestRunTests.cs   T036 RunEventsTests.cs   T037 ExecuteRunTests.cs
T038 SandboxApiContractTests.cs   T039 runStore.test.ts   T040 SandboxPanel.test.tsx
# Then the two Domains together:
T042 orchestrator Domain   T046 worker Domain
```

## Implementation strategy

### MVP first

Setup, then Foundational, then US1, US2 and US3 (all P1). Together they are the smallest
shippable sandbox: it runs, it accepts only generated SQL from the owner, and it is contained. Stop
there and validate with quickstart §3 – §6.

### Incremental delivery

1. US4 (quotas) before letting more than one person use the stack.
2. US5 (history).
3. US6 (cancel).
4. Polish: perf, burst, scan, review, ADR acceptance.

## Notes

- Every task cites the requirement IDs it serves, in its description or its phase (I.2).
- A deviation from this plan during implementation needs an ADR or an as-built note before merge
  (I.4).
