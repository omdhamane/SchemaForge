# Local Docker Compose stack

Runs SchemaForge on your machine from production builds (Constitution X.7). This first slice has
one service, `web`: the visual schema editor (feature 001), served by a Caddy container.
Design and contracts: [`specs/002-local-compose-stack/`](../../specs/002-local-compose-stack/).

## Prerequisites

- **Windows**: Docker Desktop 4.98 or later with the WSL2 backend.
- **Linux**: Docker Engine 29 or later with the Compose plugin (v2 or later).
- Nothing else for the stack itself. Running the tests against it also needs the repository's
  Node.js 24 and pnpm setup (see the root README).

## Start

From the repository root:

```bash
docker compose up --build -d --wait
```

- `--build` builds the image from your working tree. The first build downloads base images and
  dependencies and takes a few minutes; later builds reuse the cache.
- `--wait` returns once the container reports healthy.
- Plain `docker compose up` (in the foreground, `Ctrl+C` to stop) also works.

Then open <http://127.0.0.1:8080>.

The editor is published on `127.0.0.1` only: other machines on your network cannot reach it.

## Stop

```bash
docker compose down
```

This stops and removes the container and the stack's networks. `docker compose ps -a` is empty
afterwards.

## Rebuild after changing the code

```bash
docker compose up --build -d --wait
```

Reload the page; the new version shows without clearing the browser cache. The editor page is
always revalidated, and the other files have content-hashed names.

## Change the port

The editor uses port `8080` on `127.0.0.1` by default. To use another port, set `SF_WEB_PORT`
(an integer from 1024 to 65535) in your shell or in an untracked `.env` file next to
`compose.yaml` (see [`.env.example`](../../.env.example)):

```bash
SF_WEB_PORT=8088 docker compose up --build -d --wait
```

PowerShell:

```powershell
$env:SF_WEB_PORT = "8088"; docker compose up --build -d --wait
```

An invalid value fails with `invalid hostPort`. If another program already uses the port, see
[Another program answers on the editor's port](#another-program-answers-on-the-editors-port).

## Health and logs

```bash
docker compose ps
```

`web` shows `running (healthy)` once it serves the editor. Docker checks
`http://127.0.0.1:8080/health/ready` inside the container every 5 seconds; three failures in a row
(about 20 seconds) turn it `unhealthy`. You can call the endpoints yourself:

- `http://127.0.0.1:8080/health/live`: `{"status":"ok","service":"schemaforge-web"}` while the
  server runs
- `http://127.0.0.1:8080/health/ready`: `{"status":"ready"}` when the editor files are present

```bash
docker compose logs -f web
```

Each request is logged as one JSON line (Constitution VII.2):

| Field           | Meaning                                                                                |
| --------------- | -------------------------------------------------------------------------------------- |
| `ts`            | Time, in Unix seconds                                                                  |
| `correlationId` | Request ID: the caller's `X-Request-ID` if it is well-formed, otherwise a generated UUID; also sent back in the `X-Request-ID` response header |
| `request`       | `method`, `uri` (path only, **never the query string**), `proto`, `host`, `remote_ip`, `client_ip` |
| `status`        | HTTP status code                                                                       |
| `size`          | Response size in bytes                                                                 |
| `duration`      | Time to handle the request, in seconds                                                 |

Request and response headers are never logged.

**Expected warnings at start**: Caddy logs `admin endpoint disabled` and `HTTP/2 skipped because
it requires TLS` (and the same for HTTP/3). Both are intended: the admin API is switched off, and
TLS is out of scope for the local stack.

**Traces and metrics** (feature 003, Article VII item 5): `web` traces each `/api/*` request
(OTLP/HTTP to the collector; the trace continues in the gateway and the engine) and serves request
metrics on `:9180`, which the collector scrapes. Port 9180 is not published.

## Services (feature 003)

| Service          | Networks                | Published                     | Notes                                                                                     |
| ---------------- | ----------------------- | ----------------------------- | ----------------------------------------------------------------------------------------- |
| `web`            | `edge`, `telemetry`     | `127.0.0.1:${SF_WEB_PORT}`     | Editor; proxies `/api/*` to the gateway (same origin, CSP unchanged)                       |
| `api-gateway`    | `edge`, `internal`      | `127.0.0.1:${SF_GATEWAY_PORT}` | Limits, timeouts, correlation IDs; reads the engine's credential from a read-only volume  |
| `schema-engine`  | `internal`              | none                          | Validation and SQL generation; writes a new credential at every start (ADR-0007)          |
| `otel-collector` | `internal`, `telemetry` | none                          | Writes the telemetry it receives to its log: `docker compose logs otel-collector` (ADR-0008) |

All four run as uid 10001 with a read-only root filesystem, all capabilities dropped and no
privilege escalation. Health: `web`, `api-gateway` and `schema-engine` have Compose health checks;
the gateway is ready only while the engine is. The collector image has no shell, so its health
(`:13133`) is checked by `verify-stack.mjs`.

## Settings

| Setting                    | Default | Meaning                                                      |
| -------------------------- | ------- | ------------------------------------------------------------ |
| `SF_WEB_PORT`              | `8080`  | Port on `127.0.0.1` where the editor is published            |
| `SF_GATEWAY_PORT`          | `8081`  | Port on `127.0.0.1` where the API gateway is published       |
| `SF_RATE_LIMIT_PER_MINUTE` | `60`    | API requests per minute per client (the web container is one) |
| `SF_ENGINE_TIMEOUT_MS`     | `5000`  | How long the gateway waits for the engine                    |
| `SF_LOG_LEVEL`             | `info`  | Gateway and engine log level                                 |

No secrets are needed and no `.env` file is required (Constitution VII.4); each service's README
lists its own variables. `SF_PROBE_OUTSIDE_HOST` only affects `verify-stack.mjs` (see [Networks](#networks)).

## Run the tests against the container

With the stack running (the tests read `SF_WEB_PORT` from your shell or `.env`, like Compose):

```bash
pnpm --filter web e2e:container
```

This runs the existing end-to-end and accessibility suites in Chromium against the container,
plus the container-only checks in `apps/web/tests/e2e/health.spec.ts`.

Before any test runs, the suite checks that SchemaForge answers on the port and stops within
seconds if it doesn't (see the troubleshooting entry below). `node infra/compose/verify-stack.mjs`
makes the same check.

## Networks

The stack defines four networks so services join the right one
(Constitution IV.5; [contract](../../specs/002-local-compose-stack/contracts/compose-stack.md#networks)):

| Network                | Outside access | Who joins                                                                                                                                          |
| ---------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaforge_edge`     | yes            | Browser-facing containers: `web` and the API gateway                                                                                               |
| `schemaforge_internal` | **no**         | Service-to-service traffic: the API gateway (also on `edge`), identity, project and schema-engine services, the sandbox orchestrator, their stores |
| `schemaforge_sandbox`  | **no**         | Disposable SQL workers only. How the orchestrator reaches the workers is decided by the sandbox feature (Constitution IV.4 – IV.5)                 |
| `schemaforge_telemetry`| **no**         | `web` and the telemetry collector, so `web` never joins `internal` (feature 003, ADR-0008)                                                          |

`internal`, `sandbox` and `telemetry` are Compose `internal` networks: no route to the outside
world, and no route to each other. Rules for later features:

1. A container joins the fewest networks it needs.
2. Only a designated gateway joins both `edge` and `internal`.
3. No container joins both `sandbox` and `internal` unless an ADR approves it.
4. Ports are published on `127.0.0.1` only.

No service joins `internal` or `sandbox` yet, and Compose only creates networks a service uses.
So `compose.yaml` has two placeholder services, `internal-anchor` and `sandbox-anchor`, with
`scale: 0`: they run no containers and only make Compose create and remove the networks. Delete
each anchor once a real service joins its network.

Check the layout and the isolation (with the stack running):

```bash
node infra/compose/verify-stack.mjs
```

It starts throwaway, locked-down probe containers on each network. Before claiming that
`internal` and `sandbox` cannot reach the outside world, it checks that `edge` can (a positive
control); the outside host is `example.com`, probed by IP. If your network blocks it, set
`SF_PROBE_OUTSIDE_HOST` to another host that answers plain HTTP.

## CI

The `container` job in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) runs on every
pull request and push to `main`. It:

1. lints `apps/web/Dockerfile` with hadolint ([`.hadolint.yaml`](../../.hadolint.yaml): warnings
   fail) and validates `compose.yaml` (`docker compose config -q`)
2. builds the image (`docker compose build`; fails if `pnpm-lock.yaml` doesn't match the
   manifests)
3. scans it with Trivy and fails on any HIGH or CRITICAL vulnerability that has a fix
4. checks reproducibility: a second build without cache must produce identical files under
   `/srv` (`node infra/compose/check-reproducible.mjs`)
5. starts the stack and runs the e2e and accessibility suites against it in Chromium
   (`pnpm --filter web e2e:container`)
6. checks the access log format (`node infra/compose/check-access-log.mjs`)
7. uploads the evidence: the `playwright-report-container` artifact, and `container-evidence`
   (Trivy SARIF and table, Compose logs)

### Required check (project owner)

The `container` job must be a **required status check** for `main`. Branch protection is not
managed in this repository's code, so the project owner enables it on GitHub:
**Settings → Branches → Branch protection rules → `main` → Require status checks to pass →**
add `Container (lint, build, scan, reproducibility, e2e against Compose)`.

### Accepted vulnerabilities

Two scanners gate CI: Trivy scans the container image (this job), and the OSV scanner scans
`pnpm-lock.yaml` (the `Dependency scans` job). Prefer fixing: upgrade the package, or add a
documented override in `pnpm-workspace.yaml` (for example the `minimatch` override until ESLint
depends on a fixed version). Only when no fix exists, accept the finding with a reason and an
expiry date: image findings in [`.trivyignore.yaml`](../../.trivyignore.yaml), dependency
findings in [`osv-scanner.toml`](../../osv-scanner.toml) (`[[IgnoredVulns]]` with `id`,
`reason` and `ignoreUntil`).

For the image, add the finding to
[`.trivyignore.yaml`](../../.trivyignore.yaml) with `id`, a `statement` explaining why, and an
`expired_at` date. Entries need review; after the date the finding fails the build again.

Run the same scan locally (Git Bash: prefix with `MSYS_NO_PATHCONV=1`):

```bash
docker run --rm -v //var/run/docker.sock:/var/run/docker.sock aquasec/trivy:latest image --severity HIGH,CRITICAL --ignore-unfixed schemaforge/web:local
```

## Troubleshooting

### Another program answers on the editor's port

**Symptom**: `docker compose up --wait` reports `web` healthy, but <http://127.0.0.1:8080> shows
something else (for example an EnterpriseDB page saying "Server is up and running"), and the
container tests stop with:

```text
Port 8080 on 127.0.0.1 is answered by another program, not SchemaForge. Set SF_WEB_PORT in .env (see infra/compose/README.md).
```

**Why**: on Windows, Docker Desktop can publish `127.0.0.1:8080` even when another program
already listens on port 8080 on all addresses. The container's health check runs inside the
container, so it passes, but your browser reaches the other program. Sometimes Docker refuses
instead, with `ports are not available: exposing port TCP 127.0.0.1:8080 … access … forbidden`;
the fix is the same.

**Find the program** (PowerShell or Command Prompt):

```powershell
netstat -ano | findstr :8080
```

```powershell
tasklist /FI "PID eq <pid>"
```

Use the number in the last column of the `LISTENING` line as `<pid>`.

**Fix**: pick a free port and put it in `.env` next to `compose.yaml`, so Compose and the tests
both use it:

```text
SF_WEB_PORT=8090
```

Then restart: `docker compose down`, then `docker compose up --build -d --wait`, and open
`http://127.0.0.1:8090`. Check with `node infra/compose/verify-stack.mjs`.

### Docker isn't running

**Symptom**: `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine` (or
`Cannot connect to the Docker daemon`). **Fix**: start Docker Desktop and wait until it reports
"Engine running", then repeat the command. After a reboot, Docker Desktop can take a minute to
start.

### The container shows `unhealthy`

If the server process stops, Docker restarts the container by itself (`restart: unless-stopped`).
If the server hangs instead, `docker compose ps` shows `unhealthy` after about 20 seconds, but
Docker does **not** restart unhealthy containers. Restart it yourself and check the logs:

```bash
docker compose restart web
```

```bash
docker compose logs --tail 50 web
```

### Git Bash rewrites container paths

Git Bash on Windows turns arguments like `/tmp` into Windows paths (`C:/Program Files/Git/tmp`),
so hand-typed `docker run … --tmpfs /tmp` commands fail with `invalid mount path`. Prefix such
commands with `MSYS_NO_PATHCONV=1`, or use PowerShell. The repository's scripts
(`infra/compose/*.mjs`) are Node.js and are not affected.

### Line endings (CRLF checkouts)

`.gitattributes` checks out `Dockerfile`, `Caddyfile`, `*.caddy`, `compose.yaml` and shell scripts
with LF line endings, so a Windows checkout builds the same image. If an editor converts them to
CRLF, Git restores LF on commit; Caddy and Docker also accept CRLF, so the build still works.
