# Sandbox worker

Executes sandbox runs (feature 005, `specs/005-sql-sandbox/`). A .NET 10 host with no public API:
only health endpoints, on the `sandbox`, `sandbox-queue` and `sandbox-telemetry` networks. It never
has the Docker socket (FR-014) and can reach only sandbox-db, RabbitMQ and its own collector
(FR-015, FR-041).

For each job from `sandbox.runs` it checks the sender (AMQP `user-id` must be `orchestrator`), the
message schema and the script's SHA-256, then:

1. provisions a fresh role and database `run_<id>` as `sandbox_admin` (no superuser, no other
   database reachable, only `plpgsql`);
2. runs the script statement by statement as the run role, with the 30 s deadline enforced from
   outside the session (cancel, then terminate 2 s later) and the server's temp-file and size
   limits;
3. on success, reads the resulting tables, columns, constraints and indexes as the run role;
4. sanitizes the log (no addresses, paths or credentials; at most 64 KiB);
5. always drops the database and role (`finally`; if that fails, the sweeper drops them within
   60 s), then publishes `RunFinished`.

A redelivered job is reported as `WORKER_STOPPED` without executing. A sweeper drops leftover
`run_%` databases and roles older than 2 minutes, at start and every 60 s.

Cancel requests arrive on the `sandbox.control` fanout, in this worker's durable queue
`sandbox.control.worker-<SF_WORKER_ID>` (messages kept 10 minutes). A running script is cancelled,
then terminated 2 s later; a job cancelled before it started is acked without being provisioned.
At start, the worker reads that queue's backlog before taking jobs, so cancels sent while it was
down still count.

## Layout

| Project | Contents |
| --- | --- |
| `src/SandboxWorker.Domain` | Sanitizer, error positions, outcomes and failure codes, deadline policy, introspection result, statement splitting |
| `src/SandboxWorker.Application` | `ExecuteRun` (accept, provision, execute, introspect, teardown, report), runs in flight, the sweeper |
| `src/SandboxWorker.Infrastructure` | Npgsql provisioning, execution and catalog queries; RabbitMQ consumer and event publisher; message schemas |
| `src/SandboxWorker.Host` | Hosting, health, JSON logging, `--probe` and `--containment-probe` |
| `tests/SandboxWorker.UnitTests` | Sanitizer, positions, deadline, statements, the use case |
| `tests/SandboxWorker.IntegrationTests` | Against the real `infra/sandbox-db` image (Testcontainers): golden results, failing scripts, privilege and limit probes, teardown, sweeper, forged jobs |
| `tests/SandboxWorker.ContractTests` | Published events and golden results against `packages/contracts/asyncapi/schemas` |

## Run and test

Requires the .NET SDK 10 (see `global.json`). Integration tests need Docker. Run from this
directory:

```bash
dotnet test --solution SandboxWorker.slnx --max-parallel-test-modules 1
```

```bash
dotnet format SandboxWorker.slnx --verify-no-changes
```

The golden result fixtures (`packages/contracts/fixtures/sandbox/v1/*.result.json`) are written on
a first run with `SF_WRITE_SANDBOX_FIXTURES=1` and then reviewed by hand; afterwards they are only
compared.

## Modes

| Command | What it does |
| --- | --- |
| (none) | Consumes jobs, executes them, sweeps leftovers |
| `--probe ready` / `--probe live` | Compose health check: exit 0 when the endpoint answers 200 |
| `--probe connect <host:port>` | Network check N4: exit 0 when a TCP connection opens |
| `--probe broker` | Broker identity checks: the worker can't queue jobs or forge `user-id` |
| `--probe leftovers` | Teardown check T1: run databases and roles left, and `/tmp` entries |
| `--containment-probe` | The fixed containment probes P1 – P11 with their run-role controls, as JSON lines. Accepts no input: the scripts are compiled in (`ContainmentProbe.cs`). Used by `infra/compose/verify-sandbox.mjs`. |

## Environment variables

| Variable | Default (Compose) | Meaning |
| --- | --- | --- |
| `SF_SANDBOX_DB_HOST`, `SF_SANDBOX_DB_PORT` | `sandbox-db`, `5432` | The sandbox database server |
| `SF_SANDBOX_DB_PASSWORD_FILE` | `/run/sf-sandbox-db/admin` | `sandbox_admin`'s password, new at every sandbox-db start (read at each connection) |
| `SF_RABBITMQ_HOST`, `SF_RABBITMQ_PORT`, `SF_RABBITMQ_PASSWORD_FILE` | `rabbitmq`, `5672`, `/run/sf-queue/password` | The job queue, as user `worker` |
| `SF_SANDBOX_CONCURRENT` | `2` | Runs executed at once (one channel each, prefetch 1) |
| `SF_WORKER_ID` | `main` | Names this worker's control queue; must differ per replica (lowercase letters, digits, dashes) |
| `SF_WORKER_CONSUME` | (on) | `false` hosts the worker without consuming (tests) |
| `SF_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

Logs are JSON lines with run IDs and outcomes; never a script, a password or a raw database
error (FR-044). GSS encryption is disabled on connections, so libpq-style GSS probing can't write
non-JSON lines.
