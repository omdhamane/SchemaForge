# Contract: Compose stack layout

`compose.yaml` at the repository root; Compose project name `schemaforge`.

## Commands

| Purpose                       | Command                                  |
| ----------------------------- | ---------------------------------------- |
| Build and start               | `docker compose up --build -d --wait`    |
| Start (no rebuild)            | `docker compose up -d --wait`            |
| Stop and remove containers    | `docker compose down`                    |
| Logs                          | `docker compose logs -f web`             |
| Health                        | `docker compose ps` (the `web` status shows `healthy`) |

Plain `docker compose up` (foreground) also works and is the "one command" of FR-001. `--wait`
returns once the health check passes, which scripts and CI need.

## Settings

| Variable      | Default | Meaning                                                    |
| ------------- | ------- | ---------------------------------------------------------- |
| `SF_WEB_PORT` | `8080`  | Port on `127.0.0.1` where the editor is published          |

All settings are optional and listed in `.env.example`. No `.env` file and no secret is needed
(FR-022).

## Services

### `web` (this feature)

| Property      | Value                                                                         | Spec           |
| ------------- | ----------------------------------------------------------------------------- | -------------- |
| Build         | context `.`, `apps/web/Dockerfile`; image `schemaforge/web:local`             | FR-003, FR-019 |
| Ports         | `127.0.0.1:${SF_WEB_PORT:-8080}:8080`                                          | FR-004         |
| User          | `10001:10001` (non-root)                                                      | FR-011         |
| Filesystem    | `read_only: true`; writable only `tmpfs /tmp` (16 MB)                         | FR-012         |
| Privileges    | `cap_drop: [ALL]`, `no-new-privileges:true`; no volumes, no Docker socket     | FR-013         |
| Health check  | `GET /health/ready` every 5 s, timeout 2 s, 3 retries, start period 5 s (a hang shows as unhealthy within about 21 s) | FR-014, SC-006 |
| Restart       | `unless-stopped`                                                              | FR-017         |
| Networks      | `edge` only                                                                   | FR-018         |

## Networks

| Network    | Outside access | Reachable from               | Who joins (now and later)                                                                  |
| ---------- | -------------- | ---------------------------- | ------------------------------------------------------------------------------------------ |
| `edge`     | Yes            | Published ports on `127.0.0.1` | Browser-facing containers: `web` now; the API gateway later                              |
| `internal` | **No** (`internal: true`) | Containers on `internal` only | Service-to-service traffic: the API gateway (also on `edge`), identity, project and schema-engine services, the sandbox orchestrator, and their databases and brokers |
| `sandbox`  | **No** (`internal: true`) | Containers on `sandbox` only  | Disposable SQL workers only. Never joined together with `internal`. The orchestrator reaches workers through a dedicated, documented path decided by the sandbox feature (Constitution IV.4 – IV.5) |

`web` does not need outbound access, but `edge` allows it. This is accepted for this slice and
revisited with the API gateway feature, when the edge design is known.

Rules for later features:

1. A container joins the fewest networks it needs.
2. No container except a designated gateway joins both `edge` and `internal`.
3. No container joins both `sandbox` and `internal` unless an ADR approves it.
4. Ports are published only on `127.0.0.1`.

## Verification (`infra/compose/verify-stack.mjs`)

One script covers networks, the loopback binding, runtime hardening and health timing.

| Check                                                           | Expected            | Spec          |
| --------------------------------------------------------------- | ------------------- | ------------- |
| Networks `edge`, `internal`, `sandbox` exist; `web` is on `edge` only | true          | US-4 #1       |
| `internal` and `sandbox` have `Internal: true`                  | true                | FR-018        |
| From a probe on `internal`: outside address                     | fails               | SC-007        |
| From a probe on `sandbox`: outside address                      | fails               | SC-007        |
| From a probe on `sandbox`: a probe container on `internal`      | fails               | SC-007        |
| From a probe on `edge`: `http://web:8080/health/live`           | 200                 | US-4          |
| Published port of `web` binds `127.0.0.1` only                  | true                | FR-004        |
| `web` runtime: user ≠ 0, `ReadonlyRootfs`, `CapDrop` ALL, `no-new-privileges` | true  | FR-011 – FR-013 |
| `docker compose up -d --wait` until `web` is healthy              | ≤ 30 s              | SC-006        |
| After the server process exits inside `web` (`kill -TERM 1`): restarted and healthy again | ≤ 30 s | FR-017 |
| After freezing the server with `SIGSTOP` from the host: health status `unhealthy`, then healthy again after `SIGCONT` | ≤ 30 s | SC-006 |

Why not `docker compose kill` and `docker compose pause` (measured, T043a): Docker treats a kill
as a deliberate stop, so `restart: unless-stopped` does not restart the container; and it marks a
paused container unhealthy at once without running the health check. Neither tests what FR-017 and
SC-006 describe.
