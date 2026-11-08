# Quickstart & Validation Guide: Local Docker Compose Stack (first slice)

How to prove the feature works once implemented. Commands run from the repository root. Formats
and rules are in [contracts/](contracts/).

## Prerequisites

- Docker Desktop 4.98 or later with the WSL2 backend (Windows), or Docker Engine 29 or later
  with Compose v2/v5 (Linux).
- Nothing else for the stack itself. The e2e checks also need the repository's Node.js 24 and
  pnpm setup (see the root README).

## Start, use, stop (User Story 1)

```bash
docker compose up --build -d --wait
```

Expected: the command returns once `web` is healthy; first build within 5 minutes, later starts
within 30 seconds (SC-001).

Open `http://127.0.0.1:8080`. Expected: the empty editor with the status "Valid". Create two
tables with a relationship, run Auto-layout, save, and open the file again; all work as in the
production build.

```bash
docker compose ps
```

Expected: `web` is `running (healthy)`.

```bash
docker compose down
```

Expected: no `schemaforge` container is left (`docker compose ps -a` is empty).

**Rebuild after a change** (US-1 #4): edit something visible in `apps/web/src`, run
`docker compose up --build -d --wait`, reload the page; the change shows without clearing the
cache.

**Other port**: `SF_WEB_PORT=9090 docker compose up -d --wait` (PowerShell:
`$env:SF_WEB_PORT=9090; docker compose up -d --wait`), then open `http://127.0.0.1:9090`.

## Security headers and policy (User Story 2)

```bash
curl -sI http://127.0.0.1:8080/
```

```bash
curl -sI http://127.0.0.1:8080/does-not-exist
```

Expected for both: every header in [http-surface.md](contracts/http-surface.md#headers-on-every-response),
no `Server` header; the second returns 404.

Automated (preview server and container):

```bash
pnpm --filter web test
```

```bash
pnpm --filter web e2e:container
```

Expected: the policy unit tests pass (meta/header forms, rendered snippet), and
`security-headers.spec.ts` and `csp.spec.ts` pass against the container.

**Drift check** (SC-004): change one value in `apps/web/security/policy.json` without rebuilding
and run `pnpm --filter web e2e:container`. `security-headers.spec.ts` must fail and name the
header. Rebuild the image and it passes again. Then hand-edit the rendered snippet inside a test
build to differ; the unit test must fail. Revert both.

**Least privilege**:

```bash
docker inspect schemaforge-web-1 --format "{{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}}"
```

Expected: `10001:10001 true [ALL] [no-new-privileges:true]`.

**Local only** (SC-005, manual): from another device on the same Wi-Fi, open
`http://<this machine's LAN IP>:8080`. Expected: the connection is refused or times out.

## Networks (User Story 4)

```bash
node infra/compose/verify-stack.mjs
```

Expected: every check in [compose-stack.md](contracts/compose-stack.md#verification-infracomposeverify-stackmjs)
reports PASS.

## Existing suites against the container (User Story 3)

```bash
pnpm --filter web e2e:container
```

Expected: all Chromium e2e and accessibility tests pass, with 0 CSP violations and 0 axe
violations (SC-002).

## CI (User Story 3)

The required `container` job builds the image, scans it (0 high/critical with a fix), checks
reproducibility, starts the stack, verifies networks, runs `e2e:container`, checks the access log
format and uploads the reports.

To check the gates fail:

- On a scratch branch, use a base image with a known fixed high vulnerability. The scan must fail.
- On a scratch branch, change `pnpm-lock.yaml` so it no longer matches a manifest. The build must
  fail at `pnpm install --frozen-lockfile`.

## Clearing feature 001's Compose item

When the `container` job passes on the PR, check "Compose verification pending" in
`specs/001-visual-schema-editor/checklists/definition-of-done.md` and link the job and its
artifacts (FR-025, SC-009).
