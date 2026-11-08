# SchemaForge

Enterprise visual database modeling platform: design relational schemas on a canvas, validate them, generate deterministic PostgreSQL DDL, and (later) test it in isolated, disposable sandboxes.

> **Status:** MVP 1 in progress. Built so far: the visual schema editor (feature 001), the local
> Compose stack (002), and the schema engine with PostgreSQL SQL export (003).
> Development follows **Spec-Driven Development** with [GitHub Spec Kit](https://github.com/github/spec-kit).

## Architecture

Built components are marked ✔; the rest is planned.

| Component | Stack | Responsibility |
|---|---|---|
| ✔ `apps/web` | React, TypeScript, React Flow, Tailwind, shadcn/ui; served by Caddy | Canvas editor and UI; proxies `/api` to the gateway |
| ✔ `services/api-gateway` | Node.js, Fastify | Ingress, rate limits, timeouts, correlation IDs, service credential towards the engine |
| `services/identity-service` | ASP.NET Core | Users, roles, tokens |
| `services/project-service` | ASP.NET Core | Projects, revisions, autosave |
| ✔ `services/schema-engine` | Python, FastAPI | Validation and PostgreSQL DDL generation (never executes SQL) |
| `services/sandbox-orchestrator` | Python, FastAPI | Sandbox job lifecycle and policy |
| `services/sandbox-worker` | Isolated runtime + PostgreSQL | Disposable SQL execution |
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

Run the editor, the API gateway, the schema engine and the telemetry collector locally with one
command (needs only Docker; no `.env` and no secrets):

```bash
docker compose up --build -d --wait
```

Then open <http://127.0.0.1:8080> and choose **Generate SQL** (Ctrl/Cmd+Alt+G). The API is also
published on <http://127.0.0.1:8081> (`/api/v1/validate`, `/api/v1/generate-sql`; contract:
[`packages/contracts/openapi/schema-engine.v1.yaml`](packages/contracts/openapi/schema-engine.v1.yaml)).
Stop it with `docker compose down`. Details, port changes and troubleshooting:
[`infra/compose/README.md`](infra/compose/README.md); settings: [`.env.example`](.env.example).

## Development workflow

1. Read `.specify/memory/constitution.md`.
2. Each feature lives in `specs/NNN-feature-name/` and goes through
   `specify → clarify → plan → tasks → analyze → implement → verify`.
3. Every PR references the requirement IDs (e.g. `FR-003`) and tasks it implements.
