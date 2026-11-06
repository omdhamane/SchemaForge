# Local Docker Compose stack

Runs SchemaForge on your machine from production builds (Constitution X.7). This first slice has
one service, `web`: the visual schema editor (feature 001), served by a Caddy container.
Design and contracts: [`specs/002-local-compose-stack/`](../../specs/002-local-compose-stack/).

> This README grows with each story of feature 002. Sections still to come: health and log
> fields, networks, CI.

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

## Logs

```bash
docker compose logs -f web
```

| Setting       | Default | Meaning                                           |
| ------------- | ------- | ------------------------------------------------- |
| `SF_WEB_PORT` | `8080`  | Port on `127.0.0.1` where the editor is published |

No other settings exist, and no secrets are needed.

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
