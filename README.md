# SchemaForge

Enterprise visual database modeling platform: design relational schemas on a canvas, validate them, generate deterministic PostgreSQL DDL, and (later) test it in isolated, disposable sandboxes.

> **Status:** Phase 0 — Discovery & initialization. No application code yet.
> Development follows **Spec-Driven Development** with [GitHub Spec Kit](https://github.com/github/spec-kit).

## Architecture (planned)

| Component | Stack | Responsibility |
|---|---|---|
| `apps/web` | React, TypeScript, React Flow, Tailwind, shadcn/ui | Canvas editor and UI |
| `services/api-gateway` | Node.js, Fastify | Ingress, auth check, rate limits, correlation IDs |
| `services/identity-service` | ASP.NET Core | Users, roles, tokens |
| `services/project-service` | ASP.NET Core | Projects, revisions, autosave |
| `services/schema-engine` | Python, FastAPI | Validation and PostgreSQL DDL generation |
| `services/sandbox-orchestrator` | Python, FastAPI | Sandbox job lifecycle and policy |
| `services/sandbox-worker` | Isolated runtime + PostgreSQL | Disposable SQL execution |
| `services/collaboration-service` | Node.js, Socket.IO | Real-time collaboration (later) |

Infrastructure: PostgreSQL, Redis, RabbitMQ, Docker Compose.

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

Run the editor locally from a production build with one command (needs only Docker):

```bash
docker compose up --build -d --wait
```

Then open <http://127.0.0.1:8080>. Stop it with `docker compose down`. Details, port changes and
troubleshooting: [`infra/compose/README.md`](infra/compose/README.md).

## Development workflow

1. Read `.specify/memory/constitution.md`.
2. Each feature lives in `specs/NNN-feature-name/` and goes through
   `specify → clarify → plan → tasks → analyze → implement → verify`.
3. Every PR references the requirement IDs (e.g. `FR-003`) and tasks it implements.
