# Research: Safe SQL Sandbox (MVP 2)

Decisions R1 – R19 for [plan.md](plan.md). Each one gives the decision, why, and what else was
considered. Requirement IDs are from [spec.md](spec.md).

## R1. Two new .NET services: orchestrator and worker

- **Clients (III.4)**: the orchestrator's clients for project-service and the engine are generated
  with Kiota from `projects.v1.yaml` and `schema-engine.v1.yaml`. The message types are generated
  from the AsyncAPI JSON Schemas with NJsonSchema. All of them live in
  `packages/contracts/generated/dotnet/`, and `contracts:check` fails on drift. Nothing that
  crosses a service boundary is a hand-written class.
- **Decision**: `services/sandbox-orchestrator` (ASP.NET Core 10 minimal API) and
  `services/sandbox-worker` (.NET 10 generic host, no public HTTP API). Both use the clean layers of
  Constitution VI.2 and the build settings of feature 004 (nullable, analyzers as errors, central
  package versions, MTP + xUnit v3, coverlet floor of 80 % on Domain and Application).
- **Why**: FR-040 asks for separate services, and FR-041 asks that only the queue connects them.
  .NET matches the other domain services, so their hardening, telemetry, health, logging and
  `--probe` patterns are reused as conventions (not as shared code, II.3). Npgsql gives exact
  PostgreSQL error fields (position, SQLSTATE, detail, hint) that FR-022 needs.
- **Alternatives**: one service that queues and executes (it would join both `internal` and
  `sandbox`, which ADR-0006 rule 3 forbids). A Python worker next to the engine (a second runtime
  for one component, and the engine must stay free of database drivers, ADR-0009). `psql` inside
  the worker (a shell-out with weaker error structure, and it adds a client binary to a chiseled
  image).

## R2. "One fresh database per job" without the Docker socket

- **Decision**: a dedicated **sandbox database server** `sandbox-db` (PostgreSQL 17, its own image
  `schemaforge/sandbox-db`) keeps its data directory on a size-limited `tmpfs` and has no volume.
  The worker connects as `sandbox_admin` (`CREATEDB CREATEROLE`, member of `pg_signal_backend`, not
  superuser). For each run it creates the role `run_<id>` (random per-run password) and the
  database `run_<id>`, both owned by `sandbox_admin`. It runs the script as `run_<id>`, reads the
  result, then drops both (`DROP DATABASE … WITH (FORCE)`, `DROP ROLE`).
- **Why**: the worker never has the Docker socket (IV.5, FR-014), so it can't start containers.
  A database and a role per run give isolation between runs inside one server (FR-010), and the
  `tmpfs` makes the server hold nothing across restarts (FR-017). PostgreSQL 16+ grants a
  `CREATEROLE` user admin rights only over the roles it created, so `sandbox_admin` can't change
  other roles.
- **Alternatives**: a container per run started by a privileged helper (needs the socket or a
  Docker API proxy, the exact thing IV.5 rules out). One database with a schema per run (the
  catalog would be shared, and one run could list another's objects). Testcontainers in the
  worker (also needs the socket).

## R3. Run role privileges (FR-011)

- **Decision**: `run_<id>` is `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION
  NOBYPASSRLS CONNECTION LIMIT 1`. The database is owned by `sandbox_admin`. The role gets
  `CONNECT` and `TEMPORARY` on its own database only, and `USAGE, CREATE` on its `public` schema
  only. `CONNECT` on `postgres`, `template1` and every other run database is revoked from `PUBLIC`.
  The role is not a member of any predefined role (`pg_read_server_files`, `pg_write_server_files`,
  `pg_execute_server_program`, `pg_monitor`, …).
- **Why**: without `CREATE` on the database, the role can't run `CREATE EXTENSION`, not even for
  "trusted" extensions, and can't create schemas. Without the predefined roles, `COPY … PROGRAM`,
  `COPY … FROM '<file>'`, `pg_read_file` and `lo_import` are refused. Not owning the database also
  means it can't `ALTER DATABASE … SET`. The engine's DDL only creates tables, constraints and
  indexes in `public`, so these privileges are enough (FR-021).
- **Defence in depth**: the `sandbox-db` image deletes every extension's control and SQL files
  except `plpgsql`, so `dblink`, `postgres_fdw`, `file_fdw` and `adminpack` don't exist even for
  `sandbox_admin`. `listen_addresses` is the `sandbox` network interface only. `pg_hba.conf` allows
  only `scram-sha-256` from the `sandbox` subnet. Which database a run role may enter is decided by
  the `CONNECT` privileges above, not by `pg_hba.conf`.

## R4. Limits and how each is enforced (FR-013)

| Limit | Default | Enforced by |
|---|---|---|
| Execution time per run | 30 s | Worker deadline, which cancels and then terminates the backend (`pg_cancel_backend`, after 2 s `pg_terminate_backend`). Also role defaults `statement_timeout = 30s` and `transaction_timeout = 35s` (PostgreSQL 17). A script that `SET`s them higher is still stopped by the worker. |
| Disk per run | 256 MiB temp files | `temp_file_limit` (superuser-only to change). The whole `tmpfs` data directory is capped at 1 GiB. |
| Database size per run | 256 MiB | The worker checks `pg_database_size` after execution and fails the run if it is over. DDL only creates empty tables, so this is a guard, not a quota. |
| Memory | `sandbox-db` 1 GiB, worker 256 MiB | Compose `mem_limit`, no swap. `work_mem` and `maintenance_work_mem` have low role defaults. |
| CPU | `sandbox-db` 2 CPUs, worker 1 CPU | Compose `cpus` |
| Processes | `sandbox-db` 64, worker 64 | Compose `pids_limit`; `max_connections = 12` |
| Open files | 1024 | Compose `ulimits.nofile` |
| Concurrency | 2 runs at once | Worker prefetch 1, 2 consumer slots (FR-012a) |
| Lock waits | 5 s | `lock_timeout` role default |

- **Why**: the statement timeout is user-settable in PostgreSQL, so the only reliable bound is
  enforced from outside the session. Container limits bound what a run can take from the machine
  (US3 AS4).
- **Known limit, local only**: runs share one PostgreSQL server. A backend that exhausts memory can
  be killed by the kernel, and PostgreSQL then restarts every backend, failing the other run in
  flight. That is acceptable for local, trusted use and is recorded in ADR-0012.

## R5. Network layout (FR-015, FR-041)

| Network | Internal | Members |
|---|---|---|
| `internal` (existing) | yes | gateway, schema engine, identity and project services, collector, **orchestrator** |
| `sandbox` (existing, anchor removed) | yes | **worker**, **sandbox-db** |
| `sandbox-queue` (new) | yes | **orchestrator**, **worker**, **rabbitmq** |
| `sandbox-state` (new) | yes | **orchestrator**, **redis** |
| `sandbox-telemetry` (new) | yes | **worker**, **sandbox-otel-collector** (a second collector instance, on no other network) |

- **Why**: ADR-0006 rule 3 (nothing on both `sandbox` and `internal`) holds. The only way from
  the application to the executor is a queue message (FR-041). `sandbox-db` is on `sandbox` only,
  so the place where SQL actually runs can reach nothing but the worker.
- **Nothing the worker can reach is on `internal`** (FR-041):
  - **Orchestrator listener.** The orchestrator is on `internal` and `sandbox-queue`, but its HTTP
    listener accepts connections only on `127.0.0.1` and on addresses outside the fixed
    `sandbox-queue` and `sandbox-state` subnets. A worker can reach the broker, never the
    orchestrator's API.
  - **Telemetry.** The application's collector stays on `internal` and `telemetry` only. The
    worker's traces go to a second instance, `sandbox-otel-collector`. It uses the same image and
    the same debug-only exporter (ADR-0008), so it forwards nothing, and it sits on
    `sandbox-telemetry` alone.
- **Alternatives**: the worker on `internal` with egress firewall rules (Compose has none, and it
  breaks rule 3). RabbitMQ on `internal` (it would put the worker's only dependency next to every
  service).

## R6. Job queue: RabbitMQ 4 (ADR-0013)

- **Decision**: pinned `rabbitmq:4-alpine` (digest), no management plugin, no published port, a
  definitions file loaded at boot:
  - exchange `sandbox` (topic);
  - quorum queue `sandbox.runs` with `x-max-length 50` and `x-overflow reject-publish`,
    `x-message-ttl` 300 000 ms, dead-lettering to `sandbox.runs.expired`;
  - queue `sandbox.events` (worker → orchestrator);
  - queue `sandbox.control.<worker>`, bound to the fanout `sandbox.control` (cancel);
  - users `orchestrator` (configure none; write `sandbox`; read `sandbox.events`,
    `sandbox.runs.expired`) and `worker` (write `sandbox` for events only; read `sandbox.runs` and
    its control queue), with per-start passwords (R8).
- **Message identity (FR-042)**: every publisher sets the AMQP `user-id` property, which RabbitMQ
  verifies against the connection's user. Consumers reject a message whose `user-id` isn't the
  expected peer (a job must come from `orchestrator`, an event from `worker`).
- **Backpressure (FR-032)**: the orchestrator checks the queue depth in Redis first (R7). The
  broker's `reject-publish` overflow is a second guard: a refused publish is a "busy" answer, never
  a silent drop (publisher confirms on).
- **Queued expiry**: the 5-minute message TTL dead-letters an unstarted job; the orchestrator
  consumes `sandbox.runs.expired` and marks the run Failed ("The sandbox was too busy").
- **Alternatives**: Redis Streams as the queue (one less component, but the user's brief names
  RabbitMQ, and broker-verified `user-id`, publisher confirms and dead-lettering come for free). A
  database-backed queue (would need a database the worker can reach).

## R7. Quotas, queue depth and short-lived results: Redis 8 (ADR-0013)

- **Decision**: pinned `redis:8-alpine` (digest) on `sandbox-state`, with no persistence (`save ""`,
  `appendonly no`), `maxmemory 256mb` with `noeviction`, ACL user `orchestrator` only (the default
  user is disabled), and a per-start password. All quota logic is one Lua script run with `EVALSHA`,
  so check-and-reserve is atomic:
  1. queue depth `< 50` (FR-032);
  2. the user's unfinished runs `< 1` (FR-030);
  3. the user's runs started in the last hour `< 20` (sorted set, rolling window, FR-031).

  If all pass, it reserves the slot. It returns which limit refused and the retry time.
- **Results**: run records, scripts, logs and results are Redis keys with a TTL (24 h after
  finishing, FR-024). A tombstone with the owner ID lives 7 days, so the owner gets "expired" and
  anyone else gets "not found".
- **Why**: TTLs give expiry without a sweeper (SC-008). Without persistence, a restart loses run
  history; that is acceptable for short-lived, regenerable results on a local stack (assumption in
  spec).
- **License note**: Redis 8 is offered under AGPLv3 among its licenses; it runs unmodified as a
  local dependency. Valkey 8 is a drop-in alternative if that ever matters; recorded in ADR-0013.
- **Alternatives**: a PostgreSQL database for the orchestrator (it would need its own migrator and
  a sweeper for expiry; no atomic sliding-window primitive). In-memory state in the orchestrator
  (lost on every restart and impossible to scale).

## R8. Credentials: per-start, per pair (ADR-0014)

- **Decision**: no secret is committed or needs a `.env` file. Each credential is generated at
  start into a `tmpfs` or volume subpath, readable only by the two parties that use it:
  - RabbitMQ users `orchestrator` and `worker`: an init job `sandbox-secrets` (one-shot, like the
    004 migrators) writes random passwords to `sandbox-queue-credentials/{orchestrator,worker}`.
    RabbitMQ loads them via a definitions file the job renders with password hashes.
  - Redis `orchestrator` user: the same job writes `sandbox-state-credentials/orchestrator`; Redis
    reads an ACL file rendered with it.
  - `sandbox_admin`: the `sandbox-db` entrypoint generates its password at every start into
    `sandbox-db-credential/admin`, which the worker mounts read-only.
  - Service calls (IV.1) follow ADR-0007 and ADR-0011, extended **per caller**. A callee writes
    one token per allowed caller and accepts each:
    - `project-service` accepts `gateway` and `orchestrator`;
    - `schema-engine` accepts `gateway` and `orchestrator`;
    - `orchestrator` accepts `gateway`.

    Logs name the calling service. As built in 004:
    - **project-service** checks `X-SF-Service-Token` (`ServiceCredential.cs`). It writes its token
      to `SF_SERVICE_TOKEN_FILE=/run/sf-service/token` on the volume
      `project-service-credential`; the gateway reads it at `/run/sf-project-service/token`.
    - **The engine** checks `Authorization: Bearer <token>` (`schema_engine/identity.py`,
      `api/auth.py`). It writes to `SF_IDENTITY_FILE=/run/sf-identity/token` on the volume
      `service-identity`; the gateway reads the same path.

    Per caller, each callee writes `<caller>/token` under its existing directory. Each caller
    mounts only its own subpath (Compose `volume.subpath`, as the 004 database credentials do) at
    the path it already uses, so the gateway's `SF_*_TOKEN_FILE` values don't change. The
    orchestrator sends `X-SF-Service-Token` to project-service and `Authorization: Bearer` to the
    engine. The engine doesn't need the user's token, because it holds no user data.
- **Why**: until now each callee had one token, which only the gateway read. Sharing it with the
  orchestrator would make the two callers indistinguishable, so zero trust (IV.1) asks for one
  credential per caller. That changes ADR-0007 and the 004 services, so I.4 needs ADR-0014.
- **Alternatives**: mTLS between services (certificate issuance is a much larger change). Reusing
  the gateway's tokens (no caller identity).

## R9. Orchestrator request flow (FR-001 – FR-006, FR-033)

`POST /api/v1/projects/{projectId}/sandbox-runs` with body `{ "revision": <int> | null }` (null =
latest). Any other property is a 422 `VALIDATION_FAILED`; there is no field that could carry SQL
(FR-001, SC-005).

1. Gateway: route table, user token check, rate limit, service credential (no logic, II.4).
2. Orchestrator: verify the user token itself (ES256 via the JWKS file, `iss`/`aud`/`exp`, as
   project-service does). The owner is the token's `sub`.
3. Redis quota script (R7); on refusal, 429 `RUN_QUOTA` or 503 `SANDBOX_BUSY` with `Retry-After`.
   Nothing about the project has been read yet (FR-033).
4. `GET /api/v1/projects/{projectId}` at project-service with the **user's** token and the
   orchestrator's credential. A 404 from project-service is passed on as 404 `PROJECT_NOT_FOUND`
   (identical to 004). An archived project gets 409 `PROJECT_ARCHIVED`.
5. `GET …/revisions/{number}/document` (`number` = the requested revision, or the project's
   `latestRevision`). The body is read as a raw stream, not deserialized, so the engine receives
   the stored bytes.
6. `POST /api/v1/generate-sql` at the engine with those bytes:
   - 200 `{ sql, warnings }` gives the script and its warnings;
   - a 422 `MODEL_INVALID` is passed on with the engine's issues (FR-004);
   - a 422 `DOCUMENT_REFUSED` (not expected for a stored revision) gives 500 (api.md §2).
7. Store the run (Queued), its script and fingerprint; publish the job with publisher confirms.
   Answer 202 with the run.

If any of steps 4 – 7 fails, the quota reservation is released. Because the client sends only an ID
and a number, the script is always the server's (FR-003).

## R10. Worker execution (FR-010 – FR-018)

1. Receive a job (prefetch 1 per slot). Check that `user-id` is `orchestrator` and that the
   envelope and payload match the schema.
2. If the delivery is marked `redelivered`, a previous attempt died mid-run: publish Failed
   ("The sandbox stopped unexpectedly") without executing, and ack (US3 AS5, FR-018).
3. Recompute SHA-256 of the script. If it differs from `scriptSha256`, publish Failed
   (`SCRIPT_MISMATCH`) and ack (FR-005).
4. Publish Running. Create the role and the database (R2, R3). `CREATE DATABASE run_<id>` failing
   with "already exists" means a duplicate delivery: ack and stop (FR-018).
5. Connect as `run_<id>` with the simple query protocol and execute the script, with the deadline
   and the cancel subscription armed.
6. On success, introspect the catalog as `run_<id>` (R11), then sanitize (R12). On error, timeout
   or cancel, record the error; the script's own transaction is rolled back, so nothing is read
   (FR-012).
7. **Always** (in `finally`): terminate the run's backends, drop the database and the role. On
   failure, retry the drop 3 times; anything left is removed by the sweeper.
8. Publish the terminal event (Succeeded, Failed, TimedOut or Cancelled) with the sanitized log and
   result, then ack the job.

**Sweeper**: at worker start and every 60 s, drop every `run_%` database and role whose run is not
in flight on this worker (FR-016: within 5 minutes). A restart of `sandbox-db` clears everything
anyway (`tmpfs`).

## R11. Introspection (FR-021)

The run role queries its own database's catalog: `pg_class`, `pg_attribute`, `pg_attrdef`
(`pg_get_expr`), `pg_constraint` (`pg_get_constraintdef`, `confdeltype`/`confupdtype`),
`pg_index`, and `format_type` for types. It filters to the `public` schema and to objects whose
owner is the run role. Ordering is by schema, table and name, so equal scripts give equal results
(tested against the 003 golden fixtures). The result is capped at 2 MiB; the perf model gives about
300 KiB.

## R12. Sanitization (FR-022, FR-023, SC-007)

A pure Domain function in the worker, developed test-first. It keeps, from Npgsql's
`PostgresException`, these fields:

- `Severity` and `SqlState`;
- `MessageText`, `Detail` and `Hint`;
- `Position`, mapped to the script line and column.

It drops `File`, `Line`, `Routine`, `InternalQuery` and `Where`. In every kept string it replaces
the run's role and database names with `run`, and redacts IPv4/IPv6 addresses, host names of the
stack, `host:port` pairs and absolute paths. The server version becomes "PostgreSQL 17". The log
is cut at 64 KiB. The orchestrator validates each event against its JSON Schema (sizes, field
lists), and scans stored text against the same patterns before storing (a second pass, SC-007).

The editor renders all of it as text, never as markup (FR-023).

## R13. Cancel (FR-026)

`POST …/sandbox-runs/{runId}/cancel`:

- **Queued run**: the orchestrator marks it Cancelled and releases its quota. The worker can't
  read Redis, so the orchestrator also publishes `RunCancelRequested` on the `sandbox.control`
  fanout. Workers remember cancelled run IDs for 10 minutes and ack such a job without executing it.
- **Running run**: the worker that holds it calls `pg_cancel_backend`, then
  `pg_terminate_backend` after 2 s. The 5-second budget of FR-026 includes the teardown.

## R14. Editor (FR-050, FR-051)

- A "Run in sandbox" header button and File-menu item for server projects (enabled only when the
  project is not archived). They open the **Sandbox panel**, a side dialog like `RevisionPanel`
  with three tabs:
  - **Result**: tables with columns, constraints and indexes;
  - **Log**;
  - **Script**: read-only, with "Copy".

  It also has a run history list.
- Status polling every 1 s while the panel shows an unfinished run (FR-020's 2 s). Polling stops
  when the run is finished or the panel closes. No new transport goes through the gateway.
- The status is a polite live region. All colours come from design tokens; the status badges use
  existing contrast-tested pairs (success, error, warning, muted).
- A run of a dirty project first asks "Save and run" / "Run saved revision" (US1 AS8).

## R15. Gateway (II.4)

Adds routes `/api/v1/projects/:projectId/sandbox-runs` and
`/api/v1/projects/:projectId/sandbox-runs/:runId{,/script,/cancel}` to the route table. They need
a user token and get the orchestrator credential. The POST route gets its own per-client rate limit
of 30 per minute (`SF_SANDBOX_RATE_LIMIT_PER_MINUTE`, next to 004's
`SF_PROJECT_RATE_LIMIT_PER_MINUTE`). An unreachable or slow orchestrator gets the gateway's generic
503 `SERVICE_UNAVAILABLE` / 504 `UPSTREAM_TIMEOUT`, as for the 004 services. The gateway adds no
quota logic: quotas belong to the orchestrator. Automated runs raise the per-client limit for the
whole run (compose-stack §5).

## R16. Events and contracts (III.2, III.5)

- **REST**: `packages/contracts/openapi/sandbox.v1.yaml`, the orchestrator's API (drafted in
  [contracts/sandbox.v1.yaml](contracts/sandbox.v1.yaml)).
- **Events**: `packages/contracts/asyncapi/sandbox.v1.yaml` with JSON Schemas for `RunRequested`,
  `RunStarted`, `RunFinished` and `RunCancelRequested` (drafted in
  [contracts/sandbox-events.v1.yaml](contracts/sandbox-events.v1.yaml)).
- **Envelope**: every message carries `eventId`, `eventType`, `eventVersion`, `occurredAt`,
  `correlationId`, `projectId` and `idempotencyKey` (`<runId>:<eventType>`).
- **Idempotency**: the orchestrator applies status transitions with a Lua compare-and-set, so a
  duplicate or stale event changes nothing.
- **Clients**: the editor client is generated from the OpenAPI document; the .NET message types
  from the JSON Schemas (NJsonSchema); the orchestrator's upstream clients from the projects and
  engine OpenAPI documents (Kiota). CI regenerates all of them and fails on drift (III.4).

## R17. Containment check (FR-045, SC-002, SC-003)

`infra/compose/verify-sandbox.mjs` runs against the stack and records a table, like
`verify-isolation.mjs`:

1. **Probe runs**: `docker compose run --rm sandbox-worker --containment-probe` provisions run
   databases with the worker's real code and executes **fixed probe scripts compiled into the
   worker image**; no input is accepted. The probes:
   - `COPY … PROGRAM`, `COPY FROM` a file, `pg_read_file`, `lo_import`;
   - `CREATE EXTENSION dblink` / `postgres_fdw`, `CREATE DATABASE`, `CREATE ROLE`, `ALTER SYSTEM`;
   - `SET statement_timeout = 0` followed by `pg_sleep(60)` (stopped at 30 s);
   - a memory-heavy sort, `temp_file_limit` exhaustion, `generate_series` into a table past the
     size guard;
   - `\connect` to another run's database, and listing other databases' objects.

   Each probe has a positive control: the same mechanism as `sandbox_admin` or as superuser in a
   throwaway server, proving the probe would succeed without the restriction.
2. **Network**: TCP probes from throwaway containers on `sandbox`:
   - to the internet (`1.1.1.1:443`);
   - to the gateway, project-db, identity-db, rabbitmq and redis;
   - to `169.254.169.254:80`.

   All must fail, with a positive control to `sandbox-db:5432`.
3. **Hardening**: the worker and `sandbox-db` are inspected for user, read-only root, capabilities,
   `no-new-privileges`, no Docker socket and no bind mounts, the limits of R4, and the absence of
   the anchor service.
4. **Teardown**: 100 runs with every outcome (some killed with `docker compose kill -s KILL
   sandbox-worker` mid-run). Afterwards `pg_database`, `pg_roles` and the worker's `/tmp` hold no
   `run_` object (SC-003).

It writes `verify-sandbox-result.txt` (git-ignored) and exits non-zero on any failure or missing
positive control. `tools/verify.cmd full` and the CI container job run it.

## R18. Testing (V.1 – V.6)

- **Unit, test-first**:
  - orchestrator Domain: run state machine, quota decision mapping, error mapping;
  - worker Domain: sanitizer, error-position mapping, introspection ordering, deadline policy.
- **Integration**:
  - orchestrator: `WebApplicationFactory` with Testcontainers RabbitMQ and Redis, and fake
    project-service and engine.
  - worker: Testcontainers with the `sandbox-db` image and RabbitMQ. It runs the 003 golden
    scripts, the perf script and failing scripts, and checks teardown.
- **Contract**: orchestrator responses against `sandbox.v1.yaml`, and every message against the
  AsyncAPI schemas. Request fuzzing for SC-005: bodies with `sql`, `script` or `document`
  properties, extra fields, oversized and wrong-typed values must all give 422 and publish nothing.
- **Editor**: Vitest unit tests for the polling store and component tests for the panel.
- **Journeys**: Playwright `@stack` journeys for US1, US2 (cross-user), US4, US5 and US6, with axe
  (SC-009).
- **Stack**: `verify-stack.mjs` gets the new services' hardening and reachability checks;
  `verify-sandbox.mjs` covers containment (R17).
- **Perf**: SC-001 (the perf model, 5 runs, median under 15 s) and SC-006 (a burst of 200 requests
  from 20 users, scripted in `verify-sandbox.mjs --burst`).

## R19. What production would need (FR-043, IV.4)

Recorded in ADR-0012 and not built here:

- a microVM per run or per worker (Firecracker, Kata Containers or gVisor-class isolation);
- a dedicated PostgreSQL per run inside that boundary;
- network policy enforced by the host, not by Compose;
- per-tenant resource accounting;
- an approved ADR before any non-local deployment.
