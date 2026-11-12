# Sandbox orchestrator

Sandbox runs of a saved project revision (feature 005, `specs/005-sql-sandbox/`). It is an ASP.NET
Core 10 service on the `internal`, `sandbox-queue` and `sandbox-state` networks, reached only
through the API gateway. Every request must carry the gateway's per-caller service credential
**and** a valid user access token; the owner is always the token's subject, and another user's
project or run is answered exactly like an unknown one (FR-002).

A run request carries only a revision number (FR-001). The orchestrator fetches that revision
from project-service with the user's token, asks schema-engine for its script, and queues a
`RunRequested` job on RabbitMQ (`sandbox.jobs`, as the broker-verified user `orchestrator`). It
keeps the run in Redis, applies the worker's `RunStarted`/`RunFinished` events after checking
their sender and schema, redacts the log a second time, and serves the run, its log, result and
script. It never connects to sandbox-db and never executes SQL.

Before anything about the project is read, a Redis Lua script reserves the run against the
per-user limits (one unfinished run, 20 per rolling hour) and the waiting queue (50); every later
refusal releases the reservation (FR-030 – FR-033). Jobs no worker starts within 5 minutes are
dead-lettered by RabbitMQ to `sandbox.runs.expired` and become failed / `QUEUE_EXPIRED`. A cancel
(`POST …/{runId}/cancel`) is published on the `sandbox.control` fanout; a queued run is cancelled
at once, a running one by its worker. Runs are listed newest first and expire after 24 h; their
owner then hears 410 `RUN_EXPIRED`, anyone else 404.

It starts only with `SF_SANDBOX_MODE=local` (ADR-0012: Docker isolation is accepted for local,
trusted use only). It listens on 127.0.0.1 and on its `internal` address, never on the sandbox
networks (FR-041).

## Layout

| Project | Contents |
| --- | --- |
| `src/SandboxOrchestrator.Domain` | Run, statuses and transitions, failure codes, limits, owner ID, stored-text scan |
| `src/SandboxOrchestrator.Application` | Use cases (request, events, get, list, script), ports, the log redactor |
| `src/SandboxOrchestrator.Infrastructure` | Redis store (Lua compare-and-set), RabbitMQ publisher and event consumer, the message schemas, project-service and engine clients (generated Kiota clients), JWKS file reader |
| `src/SandboxOrchestrator.Api` | HTTP endpoints, service-credential and token checks, error envelope, health, logging, listener addresses, `--probe` and `--render-secrets` |
| `tests/SandboxOrchestrator.UnitTests` | Domain and application rules, secrets rendering, listener and body parsing |
| `tests/SandboxOrchestrator.IntegrationTests` | The API against real RabbitMQ and Redis configured as in the stack (Testcontainers), with fakes for project-service and the engine |
| `tests/SandboxOrchestrator.ContractTests` | Responses checked against `packages/contracts/openapi/sandbox.v1.yaml`; messages against `packages/contracts/asyncapi/schemas` |

The message types and the upstream clients are generated into `packages/contracts/generated/dotnet`
by `pnpm --filter contracts generate` (Constitution III.4); none is written by hand.

## Run and test

Requires the .NET SDK 10 (see `global.json`). Integration and contract tests need Docker. Run
from this directory:

```bash
dotnet test --solution SandboxOrchestrator.slnx --max-parallel-test-modules 1
```

```bash
dotnet format SandboxOrchestrator.slnx --verify-no-changes
```

From the repository root, `tools\verify.cmd` runs these plus the coverage floor.

## Modes

| Command | What it does |
| --- | --- |
| (none) | Serves the sandbox API |
| `--probe ready` / `--probe live` | Compose health check: exit 0 when the endpoint answers 200 |
| `--render-secrets` | The one-shot `sandbox-secrets` job (no network): generates the RabbitMQ and Redis passwords once per volume, renders `infra/rabbitmq` and `infra/redis` templates with their hashes, and writes each password for its one consumer (mode 0400). Never prints a secret. |

## Environment variables

| Variable | Default (Compose) | Meaning |
| --- | --- | --- |
| `SF_SANDBOX_MODE` | `local` | Must be `local`, or the service refuses to start (ADR-0012) |
| `SF_SERVICE_TOKEN_FILE` | `/run/sf-service/token` | Where the per-caller credentials are written (`<dir>/<caller>/token`, ADR-0014) |
| `SF_SERVICE_CALLERS` | `gateway` | Callers that get a credential |
| `SF_JWKS_FILE` | `/run/sf-keys/jwks.json` | identity-service's public key (read-only) |
| `SF_JWKS_RELOAD_SECONDS` | `5` | How often the key file is re-read |
| `SF_PROJECT_URL`, `SF_PROJECT_TOKEN_FILE` | `http://project-service:8080`, `/run/sf-project-service/token` | project-service and the orchestrator's credential for it |
| `SF_ENGINE_URL`, `SF_ENGINE_TOKEN_FILE` | `http://schema-engine:8000`, `/run/sf-schema-engine/token` | schema-engine and the orchestrator's credential for it |
| `SF_UPSTREAM_TIMEOUT_MS` | `5000` | Timeout of each upstream call |
| `SF_RABBITMQ_HOST`, `SF_RABBITMQ_PORT`, `SF_RABBITMQ_PASSWORD_FILE` | `rabbitmq`, `5672`, `/run/sf-queue/password` | The job queue, as user `orchestrator` |
| `SF_REDIS_HOST`, `SF_REDIS_PORT`, `SF_REDIS_PASSWORD_FILE` | `redis`, `6379`, `/run/sf-state/password` | The run store, as user `orchestrator` |
| `SF_SANDBOX_QUEUE_SUBNET`, `SF_SANDBOX_STATE_SUBNET` | `10.89.250.0/24`, `10.89.251.0/24` | Networks it must not listen on (FR-041) |
| `SF_SANDBOX_TIME_SECONDS` | `30` | Run time limit (at most 30) |
| `SF_SANDBOX_UNFINISHED_PER_USER`, `SF_SANDBOX_HOURLY_RUNS`, `SF_SANDBOX_WAITING` | `1`, `20`, `50` | Quotas and queue size (US4) |
| `SF_SANDBOX_RETENTION_SECONDS` | `86400` | How long a run is kept |
| `SF_TEMPLATES_DIR`, `SF_QUEUE_CONFIG_DIR`, `SF_QUEUE_CREDENTIALS_DIR`, `SF_STATE_CONFIG_DIR`, `SF_STATE_CREDENTIALS_DIR` | `/app/templates`, `/run/sf-queue-config`, … | `--render-secrets` only |
| `SF_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

Logs are JSON lines with the correlation ID and the caller; they never contain a script, a token
or a password (FR-044).
