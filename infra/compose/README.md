# Local Docker Compose stack

Runs SchemaForge on your machine from production builds (Constitution X.7). This first slice has
one service, `web`: the visual schema editor (feature 001), served by a Caddy container.
Design and contracts: [`specs/002-local-compose-stack/`](../../specs/002-local-compose-stack/).

> This README grows with each story of feature 002. Sections still to come: health and log
> fields, networks, CI, troubleshooting.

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

If the port is already in use, Compose stops with `ports are not available: exposing port TCP
127.0.0.1:8080`. On Windows the message continues with "An attempt was made to access a socket in
a way forbidden by its access permissions". Another program holds the port (on the reference
laptop, a local Apache `httpd` uses 8080); choose a different `SF_WEB_PORT`. An invalid value
fails with `invalid hostPort`.

## Logs

```bash
docker compose logs -f web
```

| Setting       | Default | Meaning                                           |
| ------------- | ------- | ------------------------------------------------- |
| `SF_WEB_PORT` | `8080`  | Port on `127.0.0.1` where the editor is published |

No other settings exist, and no secrets are needed.

## Run the tests against the container

With the stack running (and `SF_WEB_PORT` set the same way, if you changed it):

```bash
pnpm --filter web e2e:container
```

This runs the existing end-to-end and accessibility suites in Chromium against the container,
plus the container-only checks in `apps/web/tests/e2e/health.spec.ts`.
