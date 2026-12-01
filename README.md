# SchemaForge

Enterprise visual database modeling platform: design relational schemas on a canvas, validate them, generate deterministic PostgreSQL DDL, and test it in isolated, disposable sandboxes.

> **Status:** MVP 2 in progress. Built so far: the visual schema editor (feature 001), the local
> Compose stack (002), the schema engine with PostgreSQL SQL export (003), accounts and
> server-saved projects (004), the SQL sandbox (005), the UI/UX polish (006) and PostgreSQL SQL
> import (007).
> Development follows **Spec-Driven Development** with [GitHub Spec Kit](https://github.com/github/spec-kit).

## Architecture

Built components are marked ✔; the rest is planned.

| Component | Stack | Responsibility |
|---|---|---|
| ✔ `apps/web` | React, TypeScript, React Flow, Tailwind, shadcn/ui; served by Caddy | Canvas editor and UI; proxies `/api` to the gateway |
| ✔ `services/api-gateway` | Node.js, Fastify | Ingress, rate limits, timeouts, correlation IDs, service credential towards the engine |
| ✔ `services/identity-service` | ASP.NET Core | Users, roles, tokens |
| ✔ `services/project-service` | ASP.NET Core | Projects, revisions, autosave |
| ✔ `services/schema-engine` | Python, FastAPI | Validation and PostgreSQL DDL generation (never executes SQL) |
| ✔ `services/sandbox-orchestrator` | ASP.NET Core, RabbitMQ, Redis | Sandbox runs: quotas, queue, history, cancel; never executes SQL |
| ✔ `services/sandbox-worker` | .NET worker + PostgreSQL 17 (`sandbox-db`) | Runs the engine's script for a saved revision in a fresh database per run, then drops it |
| `services/collaboration-service` | Node.js, Socket.IO | Real-time collaboration (later) |

Infrastructure: Docker Compose ✔ and an OpenTelemetry Collector ✔ (`infra/otel`); later PostgreSQL,
Redis, RabbitMQ. Decisions are recorded in [`docs/adr/`](docs/adr/).

## Prerequisites

| Tool | Version |
|---|---|
| Git | 2.4x+ |
| Node.js | 24 LTS (+ pnpm 10) |
| .NET SDK | 10 |
| Python | 3.13 (managed per-project by `uv`) |
| uv | latest |
| Docker (or approved alternative) | Required from Phase 1 infra onwards |
| Spec Kit (`specify` CLI) | latest |

## Run in Docker

Run the whole stack locally with one command: the editor, the API gateway, the schema engine,
accounts and projects, the sandbox and the telemetry collectors (needs only Docker; no `.env` and
no secrets):

```bash
docker compose up --build -d --wait
```

Then open <http://127.0.0.1:8080> and choose **Generate SQL** (Ctrl/Cmd+Alt+G). The API is also
published on <http://127.0.0.1:8081> (`/api/v1/validate`, `/api/v1/generate-sql`; contract:
[`packages/contracts/openapi/schema-engine.v1.yaml`](packages/contracts/openapi/schema-engine.v1.yaml)).
Sign up, open a project and choose **Run in sandbox** to run its saved revision's script in a
fresh PostgreSQL 17 database and see the resulting tables, the log and the script; **File >
Sandbox runs…** lists the project's runs of the last 24 hours.

> **The sandbox is for local, trusted use only.** It isolates runs with Docker containers,
> private networks and PostgreSQL privileges, and it runs only the scripts SchemaForge generates
> from your saved project, never typed SQL. Docker is not a security boundary against a determined
> attacker: running the sandbox for untrusted users requires a microVM or an equivalent layer.
> The service refuses to start unless `SF_SANDBOX_MODE=local`. See
> [ADR-0012](docs/adr/0012-sandbox-threat-model-and-isolation.md).

Stop it with `docker compose down`. Details, port changes and troubleshooting:
[`infra/compose/README.md`](infra/compose/README.md); settings: [`.env.example`](.env.example).

## Run without building

Every release tag (`v1.2.0`) publishes the service images to the GitHub Container Registry as
`ghcr.io/omdhamane/schemaforge-<service>:1.2.0` (the tag without its `v`; workflow
[`.github/workflows/release.yml`](.github/workflows/release.yml)). The run summary lists each image
with its digest. [`compose.release.yaml`](compose.release.yaml) is the same stack as `compose.yaml`,
run from those images instead of building them. It needs only Docker, this one file, and the
release you want:

```bash
SF_VERSION=1.2.0 docker compose -f compose.release.yaml pull
```

```bash
SF_VERSION=1.2.0 docker compose -f compose.release.yaml up -d --wait
```

On Windows (PowerShell), set the version first with `$env:SF_VERSION = "1.2.0"`, or put
`SF_VERSION=1.2.0` in `.env` next to the file. Then open <http://127.0.0.1:8080> as above, and stop
it with `docker compose -f compose.release.yaml down`. The settings of [`.env.example`](.env.example)
apply unchanged. Both Compose files use the project name `schemaforge` and share its volumes, so run
one of them at a time.

If the packages are private, sign in first with a token that can read packages
(`docker login ghcr.io`). `compose.release.yaml` is generated from `compose.yaml`
(`node infra/compose/make-release-compose.mjs`); CI fails if it is out of date.

## Development workflow

1. Read `.specify/memory/constitution.md`.
2. Each feature lives in `specs/NNN-feature-name/` and goes through
   `specify → clarify → plan → tasks → analyze → implement → verify`.
3. Every PR references the requirement IDs (e.g. `FR-003`) and tasks it implements.
