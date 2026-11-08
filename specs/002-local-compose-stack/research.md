# Research: Local Docker Compose Stack (first slice)

**Feature**: `002-local-compose-stack` · **Date**: 2026-11-06 · **Spec**: [spec.md](spec.md)

Findings marked **(measured)** were checked on the primary machine (Windows 11, Docker Desktop
4.98, Engine 29.9.2, Compose v5.6.1, WSL2) with a prototype container during planning.

## R1. Web server for the editor container

- **Decision**: **Caddy 2** (official `caddy:2-alpine` image, v2.11.9 at planning time), configured
  by a committed Caddyfile.
- **Rationale**:
  - FR-010 forbids revealing the server software. Caddy removes its `Server` header with
    `header -Server` **(measured: no `Server` header on 200, 404 and health responses)**. Stock
    nginx always sends `Server: nginx`; removing it needs the third-party headers-more module,
    which the official images do not include.
  - FR-015 wants structured JSON access logs. Caddy logs JSON natively. Log field filters remove
    the query string and all request and response headers, and `log_append` adds a top-level
    `correlationId` **(measured)**.
  - Health (FR-014): `respond` handles `/health/live`; a `file` matcher makes `/health/ready`
    answer 200 only when `index.html` exists, otherwise 503.
  - Errors: a `handle_errors` block re-imports the security headers, so 404s carry them
    **(measured)**.
  - It runs under every FR-011 – FR-013 restriction **(measured: `--user 10001:10001 --read-only
    --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp` starts and serves on :8080)**.
    The binary's file capability is `cap_net_bind_service=p` (permitted only, not effective), so
    exec does not fail when capabilities are dropped. Port 8080 needs no capability.
- **Configuration notes**: `admin off` (no admin API on :2019), `auto_https off`,
  `persist_config off`; `XDG_DATA_HOME` and `XDG_CONFIG_HOME` point into the tmpfs; listen on
  `:8080`. Caddy warns at start that HTTP/2 and HTTP/3 are skipped without TLS; this is expected
  (TLS is out of scope).
- **Alternatives**: nginx / nginx-unprivileged (fails FR-010 without an extra module; JSON logs
  only through a hand-written `log_format`). `static-web-server` (small, but less widely known,
  and its health endpoint is fixed at `/health`). Node.js `serve` (needs a Node runtime in the
  final image: larger attack surface).

## R2. Single source of truth for the security policy (FR-006, FR-007)

- **Decision**: `apps/web/security/policy.json` holds the CSP directives and the other security
  headers. A small TypeScript module, `apps/web/security/policy.ts`, reads it and exposes:
  - `contentSecurityPolicy("meta" | "header")`, the policy string. `"meta"` omits directives
    browsers ignore in a `<meta>` tag (`frame-ancestors`; Chrome logs a console warning for it,
    which `csp.spec.ts` would report).
  - `securityHeaders()`, every header for HTTP delivery, including the header-form CSP.
  - `renderCaddySnippet()`, the Caddyfile `(security_headers)` snippet.
- **Consumers**: `vite.config.ts` (meta tag and preview headers, replacing today's inline
  `CONTENT_SECURITY_POLICY` constant); the image build, which runs the renderer and writes
  `security-headers.caddy` next to the committed Caddyfile; tests (below).
- **Drift checks** (SC-004, one per place):
  1. A unit test checks the meta string equals the header string minus header-only directives.
  2. A unit test checks the rendered snippet contains every header from `securityHeaders()`
     exactly, and that the committed Caddyfile imports the snippet in the site block and in
     `handle_errors`.
  3. A new e2e spec, `security-headers.spec.ts`, requests the page, a hashed script, the worker
     script, both health endpoints (container only) and a missing path. It compares each response
     header to `securityHeaders()`. It runs against the preview server (existing e2e job) and the
     container (new job), so both servers are checked against the source.
  4. The existing `csp.spec.ts` checks the meta tag in the served page.
- **Rationale**: the renderer runs at image build, so the container cannot hold a hand-edited
  copy. Every place is generated from, or tested against, one file.
- **Alternatives**: Caddy environment placeholders (`{$CSP}`): the value still has to come from
  somewhere, and quoting a policy through Compose env files is fragile. A shared package in
  `packages/`: only `apps/web` uses the policy, so a package is premature (IX.2).

## R3. Header values (FR-007)

- **Decision**:
  - CSP: today's policy plus `frame-ancestors 'none'` in the header form.
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `X-Frame-Options: DENY`
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(),
    browsing-topics=()`
- **Rationale**: `interest-cohort` (FLoC) has been removed from browsers and Chrome logs
  "Unrecognized feature" for it; `browsing-topics` is its replacement and satisfies the spec's
  "interest-cohort/topics" item. Every listed feature is unused by the editor. The File System
  Access API is not governed by Permissions-Policy, so saving keeps working.
- **Alternatives**: a longer Permissions-Policy list. Each unknown token produces a console
  warning in some browser, so the list stays at features that are both recognized and
  security-relevant.

## R4. Caching (FR-009, spec edge case "stale browser cache")

- **Decision**: `Cache-Control: public, max-age=31536000, immutable` for `/assets/*`. Vite
  content-hashes everything there, including the worker script. `Cache-Control: no-cache` for
  every other path, so `index.html` is revalidated on each load **(measured: `/` and `/?q=…` get
  `no-cache`, a hashed asset gets `immutable`)**. A matcher on the path `/index.html` does not
  catch `/`; use `not path /assets/*`.
- **Alternatives**: `no-store` everywhere (slower reloads, no benefit for hashed files).

## R5. Correlation IDs (FR-015, Constitution VII.2)

- **Decision**: a Caddy `map` keeps an incoming `X-Request-ID` that matches
  `^[A-Za-z0-9._-]{1,64}$` (regex capture `${1}`). Otherwise it uses a generated UUID
  (`{http.request.uuid}`). The value goes to the response header `X-Request-ID` and to the access
  log as `correlationId` **(measured: `abc-123` echoed; `<script>` replaced by a UUID)**.
- **Rationale**: the gateway (later) will forward the same header, so IDs line up across
  services. Validation stops log injection through the header.

## R6. Build: reproducible from the lockfile (FR-003, FR-019)

- **Decision**: a multi-stage `apps/web/Dockerfile`, built with the repository root as context:
  1. `build` stage on `node:24-alpine@sha256:…` (Node 24.22.2 at planning time).
     `corepack enable` provides the pnpm version pinned in the root `packageManager` field
     (`pnpm@10.34.9`). It runs `pnpm install --frozen-lockfile`, which fails if the lockfile
     doesn't match the manifests, then `pnpm --filter web build`. Inside the Linux build stage
     corepack needs no administrator rights; research R12 of feature 001 avoided it only on the
     Windows host.
  2. `security` step: runs `renderCaddySnippet()` to write `security-headers.caddy`.
  3. `runtime` stage on `caddy:2-alpine@sha256:…`. It copies `dist/` to `/srv`, the Caddyfile
     and snippet to `/etc/caddy/`, and sets `USER 10001:10001`. No build tools or Node in the
     final image.
- **Reproducibility check**: CI builds the image twice with `--no-cache` and compares
  `sha256sum` of every file under `/srv` (SC-008). Vite output hashes are content-based, so the
  same commit gives the same files.
- **Line endings**: `.gitattributes` keeps `*.caddy`, `Caddyfile`, `Dockerfile`, `*.sh` and
  `compose.yaml` as LF, so a Windows CRLF checkout builds the same image.
- **`.dockerignore`**: excludes `node_modules`, `dist`, `coverage`, test results, `.git` and local
  env files, so the build context is small and host artifacts never enter the image.
- **Alternatives**: building on the host and copying `dist/` (needs host Node; breaks FR-003).
  `npm i -g pnpm@x` (works, but duplicates the version pinned in `packageManager`).

## R7. Base image pinning (FR-019)

- **Decision**: pin both base images by digest with the tag beside it, for example
  `caddy:2.11.9-alpine@sha256:…`. Digests at planning time: `caddy:2-alpine` →
  `sha256:78bd3502…ade9`; `node:24-alpine` → `sha256:a34ab6d7…67c8`. The implementation pins the
  exact version tags' digests. Updates go through Dependabot's `docker` ecosystem, so digest
  bumps arrive as reviewed pull requests.
- **Rationale**: digests are immutable; a tag alone can change under the same name.

## R8. Vulnerability scanning in CI (FR-020, Constitution IV.8)

- **Decision**: **Trivy** (via `aquasecurity/trivy-action`, pinned to a commit SHA) scans the
  built runtime image with `--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1`. It uploads
  a table report and SARIF as artifacts. Accepted exceptions live in `.trivyignore.yaml`; each
  entry needs a `statement` (reason) and `expired_at`, and Trivy stops ignoring it after that date.
- **Baseline (measured)**: Trivy 0.76.2 reports **0** high or critical vulnerabilities with a fix
  for `caddy:2-alpine` (Alpine 3.24.4 and the Caddy Go binary). The gate passes from day one.
- **Alternatives**: Grype (comparable; Trivy's YAML ignore file has native expiry). Docker Scout
  (needs a Docker account in CI: a secret, against FR-022).

## R9. Compose stack (FR-001 – FR-004, FR-011 – FR-018)

- **Decision**: `compose.yaml` at the repository root (so `docker compose up` works from there),
  project name `schemaforge`, one service `web`:
  - `build: { context: ., dockerfile: apps/web/Dockerfile }`, `image: schemaforge/web:local`
  - `ports: ["127.0.0.1:${SF_WEB_PORT:-8080}:8080"]`
  - `user: "10001:10001"`, `read_only: true`, `cap_drop: [ALL]`,
    `security_opt: ["no-new-privileges:true"]`, `tmpfs: ["/tmp:size=16m,mode=1777"]`
  - `healthcheck`: `wget -q --spider http://127.0.0.1:8080/health/ready` (busybox wget is in the
    image), interval 5 s, timeout 2 s, retries 3, start period 5 s. This meets SC-006
    (measured in T043a: healthy 6 s after start; a frozen server unhealthy after 19 – 22 s). The
    first values, 10 s / 3 s, took 44 s to report a hang.
  - `restart: unless-stopped` (FR-017: recovers from crashes, stays down after `docker compose
    stop`/`down`).
  - `networks: [edge]`
  - No volumes, no Docker socket, no environment secrets.
- **Networks** (FR-018): `edge` (default bridge driver); `internal` and `sandbox`, both with
  `internal: true` (no external gateway, so no outside access). Separate bridge networks are not
  routed to each other, so `sandbox` cannot reach `internal`. Later services join as documented in
  [contracts/compose-stack.md](contracts/compose-stack.md).
- **Port in use**: Compose reports the bind error with the port number; the README explains
  setting `SF_WEB_PORT`.
- **Loopback only**: on Docker Desktop, `127.0.0.1:` bindings listen only on the Windows host's
  loopback interface. Automated check: `docker compose port web 8080` must return `127.0.0.1:…`.
  The LAN check (SC-005) is a manual step in the quickstart.

## R10. Running the existing suites against the container (FR-021)

- **Decision**: a second config, `playwright.container.config.ts`, reuses the base config. It
  targets `http://127.0.0.1:${SF_WEB_PORT:-8080}` (overridable with `SF_BASE_URL`), has no
  `webServer`, and defines one Chromium project named `container`. The script
  `pnpm --filter web e2e:container` runs it and needs no environment variables, so it is the same
  on Windows and Linux. Existing tests don't change; new container-only checks (health endpoints,
  `X-Request-ID`) skip outside the `container` project.
- **CI** (required check, Clarifications Q2): a new `container` job:
  1. Builds the image.
  2. Runs the Trivy scan.
  3. Runs the reproducibility check.
  4. `docker compose up -d --wait`.
  5. Runs the network verification script.
  6. Runs `e2e:container`.
  7. Uploads the Playwright report and scan reports.
  8. `docker compose down`.
- **Rationale**: building once per job avoids building and scanning different images.

## R11. Network verification (SC-007, User Story 4)

- **Decision**: `infra/compose/verify-stack.mjs` (Node, no dependencies). For each network it
  starts a throwaway container from the already-built web image with its entrypoint overridden
  to `wget`, attempts the connections in the contract, and checks which succeed. Reusing the web
  image avoids pulling another image in CI.
  - From `internal`: an outside address must fail.
  - From `sandbox`: an outside address and a probe container on `internal` must both fail.
  - From `edge`: the web container must answer.
- **Alternatives**: a shell script (Windows developers would need WSL or Git Bash); a separate
  test framework (unneeded for a dozen checks).

## R12. Constitution items specific to this feature

- **VII.3** (OpenTelemetry): the `web` container is a static edge component, exempt from VII.3
  under Article VII item 5 (constitution v1.0.2, ADR-0005) until the stack has a collector
  (Clarifications Q1; amended after `/speckit-analyze` finding C1).
- **VII.4** (README documents environment variables): `SF_WEB_PORT`, the only setting, is in
  `.env.example` and the Compose README.
- **IX.1** (new infrastructure component needs an ADR): Docker Compose is the environment X.7
  requires. The web server (Caddy) and the network layout are recorded in ADR-0006 anyway, since
  later services build on them.
- **IV.5** (sandbox isolation): this feature only creates the `sandbox` network with no outside
  access and no route to `internal`. Resource limits, the read-only root filesystem and dropped
  capabilities for sandbox workers belong to the sandbox feature. The web container already
  follows the same hardening.
