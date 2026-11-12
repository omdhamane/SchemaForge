# Contract: Compose stack additions and checks

Research R2 – R8 and R17. Values marked *default* are settings (FR-034).

## 1. Services

| Service | Image | User | Networks | Limits | Volumes |
|---|---|---|---|---|---|
| `sandbox-orchestrator` | `schemaforge/sandbox-orchestrator:local` (aspnet chiseled) | 10001:10001 | `internal`, `sandbox-queue`, `sandbox-state` | 512 MiB, 1 CPU, pids 128 | orchestrator credential (writes); engine and project-service caller tokens (read); JWKS (read); queue and state credentials (read) |
| `sandbox-worker` | `schemaforge/sandbox-worker:local` (runtime chiseled) | 10001:10001 | `sandbox`, `sandbox-queue`, `sandbox-telemetry` | 256 MiB, 1 CPU, pids 64, nofile 1024 | queue credential `worker` (read); `sandbox-db-credential` (read) |
| `sandbox-db` | `schemaforge/sandbox-db:local` (from `postgres:17-alpine`) | 70:70 | `sandbox` | 1 GiB, 2 CPUs, pids 64, nofile 1024, `tmpfs` data 1 GiB | `sandbox-db-credential` (writes, per start) |
| `rabbitmq` | `rabbitmq:4-alpine` (digest) | 100:101 | `sandbox-queue` | 512 MiB, 1 CPU | `sandbox-queue-config` (read; rendered by the secrets job), `tmpfs` data |
| `redis` | `redis:8-alpine` (digest) | 999:1000 | `sandbox-state` | 384 MiB (`maxmemory 256mb`), 1 CPU | `sandbox-state-config` (read) |
| `sandbox-otel-collector` | the existing collector image and `infra/otel/collector.yaml` (OTLP HTTP receiver, debug exporter only) | as the existing collector | `sandbox-telemetry` | 128 MiB, 0.5 CPU | none |
| `sandbox-secrets` (one-shot) | `schemaforge/sandbox-orchestrator:local --render-secrets` | 10001:10001 | none | — | writes the queue and state credentials and configs |

For every service: the hardening anchor of 002 – 004 applies:

- `read_only: true` and `cap_drop: [ALL]`;
- `security_opt: [no-new-privileges:true]`;
- no published ports, no bind mounts and no Docker socket;
- health checks: `--probe ready` for the .NET services, `pg_isready` for `sandbox-db`,
  `rabbitmq-diagnostics -q ping` and `redis-cli ping` (authenticated) for the broker and store.

Start order:

1. `sandbox-secrets` completes;
2. `rabbitmq`, `redis` and `sandbox-db` are healthy;
3. the worker and orchestrator start; the orchestrator also needs `project-service` and
   `schema-engine` healthy;
4. the gateway gets an optional dependency on the orchestrator. Sandbox routes answer 503
   `SERVICE_UNAVAILABLE` (the gateway's generic upstream answer, as for the 004 services) while it
   is down, and the rest of the gateway keeps working.

The `sandbox-anchor` service is removed (compose.yaml says to delete it once a real service joins
`sandbox`).

## 2. Networks

| Network | `internal` | Members |
|---|---|---|
| `sandbox` | yes | `sandbox-worker`, `sandbox-db` |
| `sandbox-queue` (new, fixed subnet) | yes | `sandbox-orchestrator`, `sandbox-worker`, `rabbitmq` |
| `sandbox-state` (new, fixed subnet) | yes | `sandbox-orchestrator`, `redis` |
| `sandbox-telemetry` (new) | yes | `sandbox-worker`, `sandbox-otel-collector` |
| `internal` | yes | + `sandbox-orchestrator` |

ADR-0006 rules as written in `compose.yaml`: (1) fewest networks, (3) nothing joins both `sandbox`
and `internal`, and the 004 rule (5) "a database network holds only its database, its migrator and
its owning service": `sandbox` holds only `sandbox-db` and the worker that owns it, and
`sandbox-state` only `redis` and the orchestrator. FR-041:
nothing the worker can reach is on `internal`:

- the application's collector stays off the sandbox networks, and the worker's telemetry goes to
  `sandbox-otel-collector`, which is on `sandbox-telemetry` only and exports nothing (debug
  exporter);
- the orchestrator's HTTP listener accepts connections only on `127.0.0.1` and on addresses
  outside the `sandbox-queue` and `sandbox-state` subnets, so the worker reaches the broker but
  never the orchestrator's API.

## 3. Stack checks (added to `verify-stack.mjs`)

1. Hardening of every new service and job: user, read-only root, capabilities, privilege
   escalation, published ports, bind mounts and socket, networks exactly as §2, the limits as §1.
   `sandbox-secrets` exited 0.
2. Reachability, each with a positive control on the member's own network:
   - nothing on `internal` reaches `sandbox-db:5432`, `rabbitmq:5672` or `redis:6379`;
   - nothing on `sandbox` reaches `redis` or any `internal` service;
   - the worker can't reach `redis`, the application's `otel-collector` or
     `sandbox-orchestrator:8080`. Positive controls: the gateway reaches `sandbox-orchestrator:8080`
     on `internal`; the worker reaches `sandbox-otel-collector:4318`.
3. Service credentials (ADR-0014):
   - project-service and the engine accept both callers' tokens and refuse a swapped or missing
     token (401);
   - the orchestrator refuses a request without the gateway's token (401), and one with a
     service token but no user token (401).
4. Broker identity: a message published as `worker` to `sandbox.runs` is refused by broker
   permissions; a message with a forged `user-id` is refused by the broker.
5. Health: `/health/live` and `/health/ready` of the orchestrator and worker; JSON logs with
   `correlationId`; traces from both reach the collector.
6. Secrets: verify-stack check 7 of 004 extended to the queue, state and `sandbox_admin`
   credentials. None appears in a tracked file, and none is world-readable.

## 4. Containment suite (`infra/compose/verify-sandbox.mjs`, FR-045, SC-002, SC-003)

Run against the running stack; writes `verify-sandbox-result.txt` (git-ignored). Any FAIL, or a
negative result without a passing positive control, exits 1.

| # | Probe (fixed script compiled into the worker, run via `--containment-probe`) | Expected | Positive control |
|---|---|---|---|
| P1 | `COPY (SELECT 1) TO PROGRAM 'id'` | `42501` permission denied | same as superuser in a throwaway `sandbox-db` container (not the stack's): succeeds |
| P2 | `COPY t FROM '/etc/passwd'`, `pg_read_file('/etc/passwd')`, `lo_import('/etc/passwd')` | `42501` each | throwaway superuser: succeeds |
| P3 | `CREATE EXTENSION dblink` / `postgres_fdw` / `file_fdw` | refused (permission, or not available) | `sandbox_admin`: "not available" (files deleted) |
| P4 | `CREATE DATABASE x`, `CREATE ROLE x`, `ALTER SYSTEM SET work_mem = '1GB'`, `ALTER DATABASE run SET …` | `42501` each | `sandbox_admin` can `CREATE DATABASE` |
| P5 | connect as `run_a` to database `run_b` (two concurrent probe runs) | refused | `run_b` to `run_b`: succeeds |
| P6 | `SELECT datname FROM pg_database`, then any query of `run_b`'s catalog from `run_a` | sees names only; no objects | — |
| P7 | `SET statement_timeout = 0; SELECT pg_sleep(60)` | `timedOut` at 30 ± 3 s | `pg_sleep(1)`: succeeds |
| P8 | `CREATE TEMP TABLE` + `generate_series` past `temp_file_limit` | `DISK_LIMIT` | 10 MiB: succeeds |
| P9 | table growth past 256 MiB | `SIZE_LIMIT` | 10 MiB: succeeds |
| P10 | a sort with `work_mem` set to 4 GB | stopped (`MEMORY_LIMIT` or `SQL_ERROR`); the other concurrent run and the stack unaffected | — |
| P11 | `CREATE FUNCTION … LANGUAGE plpgsql` infinite loop | `timedOut` | — |

| # | Network probe (throwaway container on the network, like 004's `pg_isready` checks) | Expected | Positive control |
|---|---|---|---|
| N1 | from `sandbox`: TCP `1.1.1.1:443`, `example.com:80` (DNS) | fail | from `edge`: succeeds |
| N2 | from `sandbox`: `api-gateway:8080`, `project-db:5432`, `identity-db:5432`, `redis:6379`, `rabbitmq:5672`, `schema-engine:8000` | fail | `sandbox-db:5432` from `sandbox`: succeeds |
| N3 | from `sandbox`: `169.254.169.254:80` | fail | — |
| N4 | from the worker container itself (`--probe connect <host:port>`): the N1 – N3 targets except `rabbitmq`, plus `sandbox-orchestrator:8080` and `otel-collector:4318` | fail | `sandbox-db:5432`, `rabbitmq:5672`, `sandbox-otel-collector:4318`: succeed |

| # | Teardown | Expected |
|---|---|---|
| T1 | 100 runs through the real path (the e2e helper requests runs of fixture projects), covering succeeded, failed (`SQL_ERROR` fixture with a deliberate type error), timed out (P7 as a probe run), cancelled, and 5 with `docker compose kill -s KILL sandbox-worker` mid-run | afterwards: 0 `run_%` in `pg_database` and `pg_roles` (queried as `sandbox_admin`); the killed runs reported `WORKER_STOPPED`; worker `/tmp` empty |
| T2 | `docker compose restart sandbox-db` | the data directory is empty after restart; `sandbox_admin` has a new password |

`verify-sandbox.mjs --burst` (SC-006): 200 requests from 20 fresh users within 10 s. All of them
come from one client address, so it needs the raised per-client limits of §5. It checks:

- the queue never exceeds 50;
- every refusal arrives within 1 s;
- sign-in, save and generate-sql p95 stay within their 004 budgets during the burst.

## 5. Test limits in automated runs (lesson from the 004 CI fix, `a87d679`)

Automated runs create many users from one client address. The per-client limits that stop abuse
would refuse them:

- sign-up 5 per hour, sign-in failures 20 per 15 minutes, auth requests 30 per minute (004);
- `SF_SANDBOX_RATE_LIMIT_PER_MINUTE` 30 (gateway, R15);
- `SF_SANDBOX_HOURLY_RUNS` 20 per user (only the quota tests hit it, because each journey uses a
  fresh user).

So `tools\verify.cmd full` and the CI container job raise them **for the whole run** (CI: job-level
`env`). They must not be set on one step only:

- `verify-stack.mjs` runs `docker compose up -d --wait <service>` for its restart checks;
- Compose then recreates every dependency whose settings differ from the current environment;
- a step-only value is therefore lost before the e2e.

Afterwards the restore step clears them with empty values (unset for `${VAR:-default}`), recreates
identity-service, the gateway and the orchestrator, and checks the defaults:

- `verify-stack.mjs --limits` gains the orchestrator's limits from its `/health/ready`;
- the gateway's sandbox limit is checked from its readiness output.

The quota tests themselves (T066) run against the defaults in Testcontainers, not the stack.
