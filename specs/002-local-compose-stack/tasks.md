---
description: "Task list for feature 002: local Docker Compose stack (first slice)"
---

# Tasks: Local Docker Compose Stack (first slice)

**Input**: Design documents from `specs/002-local-compose-stack/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Included. The project works test-first (Constitution V.1, V.5, V.6), so each story
starts with tests or check scripts that must fail before the implementation exists.

**Organization**: by user story (spec.md), so each story can be implemented and verified on its
own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US4 from spec.md

## Conventions for every task

- Commands run from the repository root unless a task says otherwise.
- On Windows Git Bash, prefix manual `docker run` commands that pass absolute container paths with
  `MSYS_NO_PATHCONV=1` (research R1, plan Implementation Notes). Scripts are Node, not Bash.
- Base image references are always `name:<version>-alpine@sha256:<digest>` (FR-019).
- Keep `'unsafe-inline'` and `'unsafe-eval'` out of every policy (Constitution IV.8).

---

## Phase 1: Setup (shared infrastructure)

**Purpose**: repository files every story needs.

- [X] T001 Draft ADR-0006 in docs/adr/0006-local-compose-stack.md (status "Proposed"):
  - Caddy as the web server (research R1: why not nginx, the measured hardening results)
  - the single policy source (R2)
  - the `edge`/`internal`/`sandbox` network layout and the rules for later services
    (contracts/compose-stack.md)
  - a reference to Article VII item 5 (constitution v1.0.2, ADR-0005) for why the `web` container
    meets VII.1 and VII.2 but not yet VII.3
  - the Constitution IX.1 reasoning
  Use the format of docs/adr/0004-retire-docker-amendment.md.
- [X] T002 [P] Create .dockerignore at the repository root excluding `**/node_modules`,
  `**/dist`, `**/coverage`, `**/test-results`, `**/playwright-report`, `.git`, `.env`, `.env.*`
  (but not `.env.example`), `specs/`, `docs/` and editor folders (research R6).
- [X] T003 [P] Update .gitattributes so `Dockerfile`, `Caddyfile`, `*.caddy`, `compose.yaml` and
  `*.sh` are checked out with LF line endings (research R6, spec edge case "Windows line
  endings").
- [X] T004 [P] Create .env.example at the repository root with a comment block and
  `SF_WEB_PORT=8080`, stating it is optional and must be an "Integer 1024–65535"
  (data-model.md Settings; FR-022).
- [X] T005 [P] Create .trivyignore.yaml at the repository root with an empty
  `vulnerabilities: []` list and a header comment. Every future entry needs `id`, a `statement`
  ("Why it is accepted (required by review)") and an `expired_at` date (data-model.md
  Vulnerability exception; FR-020).
- [X] T006 [P] Add a `docker` ecosystem entry for `/apps/web` (weekly) to .github/dependabot.yml,
  creating the file if missing, so base image digest updates arrive as pull requests
  (research R7).

- [X] T006a [P] Add `/infra/ @omdhamane` and `/compose.yaml @omdhamane` to CODEOWNERS (repository root, where the file lives) so
  the new paths have explicit owners (Constitution II.1; analysis O1).
---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the security policy source and the test plumbing for running suites against a
container. US1 needs the container base URL support; US2 needs the policy module.

**⚠️ CRITICAL**: no user story work starts until this phase is complete.

- [X] T007 Write apps/web/tests/unit/security/policy.test.ts (must fail: the module does not exist
  yet), per contracts/security-policy-source.md:
  - `contentSecurityPolicy("header")` serializes directives in file order as
    `name value value; …` joined by `"; "`; it equals today's `CONTENT_SECURITY_POLICY` from
    apps/web/vite.config.ts plus `frame-ancestors 'none'`.
  - `contentSecurityPolicy("meta")` equals the header form without every `headerOnlyDirectives`
    entry.
  - Neither form contains `'unsafe-inline'` or `'unsafe-eval'`.
  - Every entry of `headerOnlyDirectives` "must be a key of `contentSecurityPolicy`".
  - `headers` "must include the five FR-007 headers; must not include `Content-Security-Policy`
    (derived) or `Server`".
  - `securityHeaders()` = `Content-Security-Policy` (header form) + every `headers` entry.
  - `renderCaddySnippet()` returns a `(security_headers)` snippet that contains `-Server`,
    `defer`, and one line per header from `securityHeaders()` with the value exactly quoted.
- [X] T008 Create apps/web/security/policy.json with exactly the shape and values in
  contracts/security-policy-source.md#shape.
- [X] T009 Implement apps/web/security/policy.ts exporting `contentSecurityPolicy(form)`,
  `securityHeaders()` and `renderCaddySnippet()`. Import the JSON with
  `import policy from "./policy.json" with { type: "json" }`. Use only syntax Node 24's
  built-in type stripping accepts (no enums, namespaces or parameter properties), so the image
  build can run it without tsx (research R6). Make T007 pass.
- [X] T010 Implement apps/web/security/render-caddy-snippet.ts: a CLI that writes
  `renderCaddySnippet()` to the path given as its first argument and exits non-zero on error.
  Check that `node apps/web/security/render-caddy-snippet.ts out.caddy` works on Node 24 without
  flags.
- [X] T011 Add `security/**/*.ts` to the TypeScript project that type-checks Node-side files
  (apps/web/tsconfig.node.json) and make sure ESLint covers apps/web/security/. Run
  `pnpm typecheck` and `pnpm lint`.
- [X] T012 Create apps/web/playwright.container.config.ts (research R10):
  - import and spread the base apps/web/playwright.config.ts
  - `baseURL` = `process.env.SF_BASE_URL ?? "http://127.0.0.1:" + (process.env.SF_WEB_PORT ?? "8080")`
  - no `webServer`
  - one project named `container` using `devices["Desktop Chrome"]`
  - `outputDir` `test-results/container` and report folder `playwright-report-container`
  Add `"e2e:container": "playwright test --config=playwright.container.config.ts"` to
  apps/web/package.json (no environment variables needed, so it is the same on Windows and
  Linux), and add the new config to apps/web/tsconfig.node.json. Tests that only apply to the
  container skip with `test.skip(testInfo.project.name !== "container", …)`. Run
  `pnpm --filter web e2e` to confirm the preview run is unchanged.

**Checkpoint**: policy module tested; Playwright can target any base URL.

---

## Phase 3: User Story 1 - Start the editor with one command (Priority: P1) 🎯 MVP

**Goal**: `docker compose up` builds and starts a container that serves the editor's production
build on `127.0.0.1:8080`; one command stops it.

**Independent Test**: on a clean clone, run `docker compose up --build -d --wait`, open
`http://127.0.0.1:8080`, create two tables with a relationship, run auto-layout, save; then
`docker compose down` leaves nothing running (spec US-1).

### Tests for User Story 1 (write first, must fail)

- [X] T013 [P] [US1] Write apps/web/tests/e2e/health.spec.ts. It skips unless the project is
  `container` (T012) and checks, per contracts/http-surface.md#endpoints:
  - `GET /health/live` → 200, `application/json`, body `{"status":"ok"}`
  - `GET /health/ready` → 200, body `{"status":"ready"}`
  - `GET /does-not-exist` → 404, not the editor page and not a listing
  - `GET /` → `Cache-Control: no-cache`
  - a hashed `/assets/*.js` (read from the page) → `Cache-Control: public, max-age=31536000,
    immutable`
  Confirm it fails with no container running.

### Implementation for User Story 1

- [X] T014 [US1] In apps/web/Dockerfile, pin both base images. Look up the current digests:
  `docker buildx imagetools inspect node:24.22.2-alpine` and
  `docker buildx imagetools inspect caddy:2.11.9-alpine` (or the latest patch versions of
  those lines). Put the `version@sha256:digest` pairs at the top of the file as
  `ARG` defaults with a comment naming the date (research R7).
- [X] T015 [US1] Write the build stage of apps/web/Dockerfile:
  - `FROM node:…-alpine@sha256:… AS build`
  - `corepack enable`
  - copy the root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` and the
    `package.json` of `apps/web`, `packages/contracts` and `packages/design-tokens` first, then
    `pnpm install --frozen-lockfile` (layer caching; fails if the lockfile is out of date,
    FR-019)
  - copy the sources and run `pnpm --filter web build`
  Build context: repository root (research R6).
- [X] T016 [US1] Write apps/web/deploy/Caddyfile, first version (research R1, R4;
  contracts/http-surface.md):
  - global: `admin off`, `auto_https off`, `persist_config off`
  - site `:8080`, `root * /srv`
  - `/health/live` → `header Content-Type application/json` + `respond {"status":"ok"} 200`
  - `@ready file /index.html`: `/health/ready` → 200 `{"status":"ready"}`, else 503
    `{"status":"not ready"}`, both with `Content-Type: application/json`
  - `@hashed path /assets/*` → `Cache-Control "public, max-age=31536000, immutable"`;
    `@page not path /assets/*` → `Cache-Control no-cache`
  - `file_server` with browsing off
  - a `handle_errors` block responding `{err.status_code} {err.status_text}` as plain text
- [X] T016a [US1] Add the security-header snippet to the image, so the US1 container already sends
  the production policy as a header (analysis I1; the existing `csp.spec.ts` checks it in T019):
  - apps/web/Dockerfile build stage: run `node apps/web/security/render-caddy-snippet.ts
    /app/security-headers.caddy`; the runtime stage (T017) copies it to
    `/etc/caddy/security-headers.caddy`
  - apps/web/deploy/Caddyfile: `import security-headers.caddy` at the top, then
    `import security_headers` inside the `:8080` site block and inside `handle_errors`
- [X] T017 [US1] Write the runtime stage of apps/web/Dockerfile:
  - `FROM caddy:…-alpine@sha256:…`
  - copy `/app/apps/web/dist` from the build stage to `/srv`, `apps/web/deploy/Caddyfile` to
    `/etc/caddy/Caddyfile`, and `/app/security-headers.caddy` (T016a) to
    `/etc/caddy/security-headers.caddy`
  - `EXPOSE 8080`
  - keep the image's default command (`caddy run --config /etc/caddy/Caddyfile --adapter
    caddyfile`)
  Build with `docker build -f apps/web/Dockerfile -t schemaforge/web:local .`.
- [X] T018 [US1] Create compose.yaml at the repository root, per contracts/compose-stack.md:
  - project `name: schemaforge`
  - service `web`: build context `.` and dockerfile `apps/web/Dockerfile`,
    `image: schemaforge/web:local`, `ports: ["127.0.0.1:${SF_WEB_PORT:-8080}:8080"]`
  - `healthcheck`: `wget -q --spider http://127.0.0.1:8080/health/ready`, interval 10s,
    timeout 3s, retries 3, start_period 5s
  - `restart: unless-stopped`
  - network `edge` (define the `edge` network here; `internal` and `sandbox` follow in US4)
- [X] T019 [US1] Run `docker compose up --build -d --wait` and `pnpm --filter web e2e:container`. health.spec.ts and every
  existing Chromium suite must pass against the container. Fix the Dockerfile or Caddyfile
  until they do. Then `docker compose down` and confirm `docker compose ps -a` is empty.
- [X] T020 [US1] Verify the rebuild path (US-1 #4): change a visible string in apps/web/src
  temporarily, run `docker compose up --build -d --wait`, reload, confirm the change appears
  without clearing the cache, then revert. Also verify `SF_WEB_PORT=9090` serves on
  `127.0.0.1:9090`, that a busy port fails with Compose's bind error naming the port (spec
  edge case), and that `SF_WEB_PORT=abc` fails with Compose's error instead of starting
  (data-model.md Settings, "Integer 1024–65535").
- [X] T021 [US1] Write the start, stop, rebuild, port and logs sections of infra/compose/README.md
  (contracts/compose-stack.md#commands, #settings), and add a "Run in Docker" link from the root
  README.md.

**Checkpoint**: the editor runs in Compose and the existing suites pass against it (MVP).

---

### Phase 3 review follow-up (port hijack on Windows)

- [X] T021a [US1] Detect when another program answers on the editor's port. **Found on the primary Windows machine**: an EnterpriseDB web service ("Server is up and running", link to enterprisedb.com) already listens on port 8080. Docker Desktop still bound `127.0.0.1:8080` without an error, `docker compose up --wait` reported the container healthy (its health check runs inside the container), but connections to `http://127.0.0.1:8080` reached the EDB service, so 57 of 58 container e2e tests failed waiting for the editor. The spec's edge case "port already in use: the start command fails" assumed Docker would refuse the bind; on Windows it does not always. Do:
  1. `/health/live` returns a stable identifying body (e.g. `{"status":"ok","service":"schemaforge-web"}`); assert it in health.spec.ts.
  2. Add a Playwright `globalSetup` to apps/web/playwright.container.config.ts that requests `/health/live` once and aborts the run within 10 s with: "Port <port> on 127.0.0.1 is answered by another program, not SchemaForge. Set SF_WEB_PORT in .env (see infra/compose/README.md)."
  3. Have `infra/compose/verify-stack.mjs` (T025) make the same check first.
  4. Add a troubleshooting entry to infra/compose/README.md: how to find the program (`netstat -ano | findstr :8080`, then `tasklist /FI "PID eq <pid>"`) and how to choose another port with `SF_WEB_PORT`.
  5. Update the spec's "Port already in use" edge case to describe this Windows behaviour.

## Phase 4: User Story 2 - Served with the production security policy (Priority: P1)

**Goal**: every response carries the policy and security headers from the single source, the
preview server sends the same headers, the container runs with least privilege, and access logs
are JSON with a correlation ID.

**Independent Test**: request the page, an asset, the worker script, both health endpoints and
a missing path; compare headers with the policy source; inspect the container's user,
filesystem and privileges; try to connect from another machine (spec US-2).

### Tests for User Story 2 (write first, must fail)

- [X] T022 [P] [US2] Write apps/web/tests/e2e/security-headers.spec.ts, per
  contracts/http-surface.md#headers-on-every-response. Import `securityHeaders()` from
  apps/web/security/policy.ts. For `/`, a hashed script and the layout worker script (read their
  URLs from the page), and `/does-not-exist`, assert:
  - every header equals the source exactly
  - no `Server` or `X-Powered-By` header
  In the `container` project only, also check:
  - `/health/live` and `/health/ready` carry the same headers
  - a request with `X-Request-ID: abc-123` gets `abc-123` back
  - a request with `X-Request-ID: <script>` gets a UUID back
  - the 404 body has no server name or version (FR-010)
  Confirm it fails against both the preview server and the container.
- [X] T023 [P] [US2] Extend apps/web/tests/e2e/csp.spec.ts: the served page's CSP meta tag must
  equal `contentSecurityPolicy("meta")` exactly. Keep its existing checks. It passes
  before and after T026 (a regression guard: today's constant already equals the meta form); the
  failing-first check for this place is T031 step 3.
- [X] T024 [P] [US2] Extend apps/web/tests/unit/security/policy.test.ts. Read
  apps/web/deploy/Caddyfile and assert `import security_headers` appears inside the `:8080` site
  block and inside `handle_errors` (contracts/security-policy-source.md#drift-checks). It passes after T016a and must fail if
  either import is removed (check by deleting one in a scratch copy).
- [X] T025 [P] [US2] Create infra/compose/verify-stack.mjs (Node 24, no dependencies, exit
  code 1 on any failure, one PASS/FAIL line per check) with the runtime and port checks from
  contracts/compose-stack.md#verification:
  - `docker inspect` of the `web` container shows a user that isn't `0`, `ReadonlyRootfs`
    true, `CapDrop` `[ALL]` and `SecurityOpt` containing `no-new-privileges:true`
  - `docker compose port web 8080` binds `127.0.0.1` only
  Confirm it fails against the US1 container. (US4 adds the network checks to this file.)

### Implementation for User Story 2

- [X] T026 [US2] Switch apps/web/vite.config.ts to the policy module: the meta tag uses
  `contentSecurityPolicy("meta")`, and `preview.headers` uses `securityHeaders()`. Remove the
  local `CONTENT_SECURITY_POLICY` constant. Keep the `CSP_MARKER` mechanism. Update its doc
  comment to point to apps/web/security/policy.json. T023 passes against the preview.
- [X] T027 [US2] Confirm the snippet from T016a covers every response: run T022 and T024 against a
  rebuilt container, and fix gaps in apps/web/deploy/Caddyfile (e.g. a `handle` block that
  bypasses the import) until both pass.
- [X] T028 [US2] Add correlation IDs and JSON access logs to apps/web/deploy/Caddyfile (research
  R5; contracts/http-surface.md#access-log-stdout):
  - `map {http.request.header.X-Request-ID} {cid}` with `~^([A-Za-z0-9._-]{1,64})$ "${1}"` and
    `default "{http.request.uuid}"`
  - `header X-Request-ID {cid}`
  - `log` to stdout with `format filter`, `wrap json`, fields `request>uri regexp \?.*$ ""`,
    `request>headers delete`, `resp_headers delete`, `request>remote_port delete`
  - `log_append correlationId {cid}`
- [X] T029 [US2] Harden the runtime (FR-011 – FR-013; contracts/compose-stack.md#web-this-feature):
  - in apps/web/Dockerfile's runtime stage, set `ENV XDG_DATA_HOME=/tmp/caddy-data
    XDG_CONFIG_HOME=/tmp/caddy-config` and `USER 10001:10001`
  - in compose.yaml's `web`, add `user: "10001:10001"`, `read_only: true`, `cap_drop: [ALL]`,
    `security_opt: ["no-new-privileges:true"]`, `tmpfs: ["/tmp:size=16m,mode=1777"]`
  Rebuild and confirm the container is healthy.
- [X] T030 [US2] Run `docker compose up --build -d --wait`, `node infra/compose/verify-stack.mjs`,
  `pnpm --filter web e2e:container` and `pnpm --filter web e2e`. T022, T023
  and T025 pass against the container, and the preview run stays green in Chromium and Firefox.
- [X] T031 [US2] Run the drift check from quickstart.md#security-headers-and-policy-user-story-2
  (SC-004), one attempt per place:
  1. Change a value in policy.json without rebuilding → security-headers.spec.ts fails against
     the container and names the header.
  2. Hand-edit the rendered snippet in a scratch build → T024's unit test fails.
  3. Hard-code a different meta policy → T023 fails.
  Revert all three. Record the outcomes for T046.
- [ ] T032 [US2] Manual LAN check (SC-005), recorded in specs/002-local-compose-stack/checklists/definition-of-done.md: from another device on the same network, open
  `http://<LAN IP>:8080` and confirm the connection is refused or times out. Record the
  outcome for T046.

**Checkpoint**: headers, least privilege and logs verified; the policy has one source.

---

## Phase 5: User Story 3 - Verified, reproducible, and scanned in CI (Priority: P2)

**Goal**: a required CI job builds the image from the lockfile with pinned bases, scans it,
proves reproducibility, runs the suites against the container, checks the log format, and
publishes the evidence that clears feature 001's Compose item.

**Independent Test**: run the workflow on a branch; then break it on scratch branches (a
vulnerable base, a stale lockfile) and see it fail (spec US-3).

### Tests for User Story 3 (write first, must fail)

- [X] T033 [P] [US3] Create infra/compose/check-access-log.mjs (Node 24, no dependencies). It
  reads `docker compose logs --no-color --no-log-prefix web`, keeps lines whose `logger` starts
  with `http.log.access`, and fails if:
  - any line isn't JSON
  - any line lacks a non-empty `correlationId`
  - any `request.uri` contains `?`
  - any line has `request.headers` or `resp_headers`
  - there are no access lines at all
  Confirm it fails against a container started with the T016 Caddyfile (no log block).
- [X] T034 [P] [US3] Create infra/compose/check-reproducible.mjs. Given an already built image tag
  (default `schemaforge/web:local`), it builds the same commit once more with
  `docker build --no-cache -f apps/web/Dockerfile -t schemaforge/web:repro .`, lists
  `sha256sum` of every file under `/srv` in both (by running `find /srv -type f -exec sha256sum
  {} +` in a container with the entrypoint overridden), sorts and compares the lists, and exits
  non-zero on any difference, printing the differing paths (SC-008). One extra build instead of
  two keeps the CI job shorter (analysis P1).
### Implementation for User Story 3

- [X] T035 [US3] Add a `container` job to .github/workflows/ci.yml (`needs: quality`, runs on
  `ubuntu-latest`). Steps:
  1. checkout; set up pnpm and Node 24; `pnpm install --frozen-lockfile`
  2. `docker compose build`
  3. Trivy scan of `schemaforge/web:local` with `aquasecurity/trivy-action` pinned to a commit
     SHA: `severity: HIGH,CRITICAL`, `ignore-unfixed: true`, `exit-code: 1`,
     `trivyignores: .trivyignore.yaml`, table output plus a SARIF file
  4. `node infra/compose/check-reproducible.mjs`
  5. `docker compose up -d --wait`
  6. `pnpm --filter web exec playwright install --with-deps chromium`
  7. `pnpm --filter web e2e:container`
  8. `node infra/compose/check-access-log.mjs`
  9. always: upload the Playwright report, the Trivy reports and `docker compose logs`
  10. always: `docker compose down`
  Update the header comment: the job is a required check (FR-020, FR-021; research R8, R10).
- [X] T035a [US3] Add linting to the start of the `container` job in .github/workflows/ci.yml
  (analysis A1): `hadolint/hadolint-action` pinned to a commit SHA for apps/web/Dockerfile,
  with a new .hadolint.yaml (failure threshold `warning`, no ignores), and
  `docker compose config -q` to validate compose.yaml. Fix any findings.
- [X] T036 [US3] Push the branch and get the `container` job green. Then, on two scratch branches
  that are deleted afterwards, confirm the gates fail:
  1. a Dockerfile base image with a known fixed high vulnerability (an old patch version) → the
     Trivy step fails
  2. a `pnpm-lock.yaml` edit that no longer matches a manifest → the build fails at
     `pnpm install --frozen-lockfile`
  Record both run URLs for T046.
- [X] T037 [US3] Document in infra/compose/README.md (CI section) that `container` must be added
  as a required status check in branch protection for `main`, and ask the project owner to
  enable it (this repository's protection rules are not managed in code).
- [X] T038 [US3] Clear feature 001's item in specs/001-visual-schema-editor/checklists/definition-of-done.md (FR-025, SC-009):
  check "Compose verification pending" and link the green `container` run and its artifacts (Playwright report, Trivy
  report). Update item X.7 there to "runs in the local Docker Compose environment (feature 002)".

**Checkpoint**: CI proves the container, with evidence; feature 001 has no open Compose item.

---

## Phase 6: User Story 4 - Networks ready for later services (Priority: P3)

**Goal**: `edge`, `internal` and `sandbox` exist; `internal` and `sandbox` have no outside access
and cannot reach each other; the rules for later services are documented.

**Independent Test**: start the stack and run the network checks; each probe reaches only what
contracts/compose-stack.md#networks allows (spec US-4).

### Tests for User Story 4 (write first, must fail)

- [X] T039 [US4] Extend infra/compose/verify-stack.mjs with the network checks from
  contracts/compose-stack.md#verification:
  - networks `schemaforge_edge`, `schemaforge_internal` and `schemaforge_sandbox` exist, and
    `web` is on `edge` only
  - `internal` and `sandbox` have `Internal: true`
  - probe containers from `schemaforge/web:local` with `--entrypoint wget` and a 5 s timeout:
    - on `internal`: an outside address (e.g. `http://1.1.1.1`) must fail
    - on `sandbox`: the outside address must fail, and so must a second probe on `internal`
      listening via `caddy respond --listen :9000 --body ok`, started detached with
      `--read-only --cap-drop ALL --tmpfs /tmp -e XDG_DATA_HOME=/tmp/d -e
      XDG_CONFIG_HOME=/tmp/c` and removed afterwards
    - on `edge`: `http://web:8080/health/live` must succeed
  Pass `--network`, `--read-only`, `--cap-drop ALL` and `--rm` to every `wget` probe. Confirm the new
  checks fail with only the `edge` network defined.

### Implementation for User Story 4

- [X] T040 [US4] Add the `internal` and `sandbox` networks to compose.yaml, both with
  `internal: true`, each with a comment stating who may join (contracts/compose-stack.md#networks
  and its four rules). `web` stays on `edge` only.
- [X] T041 [US4] Add `node infra/compose/verify-stack.mjs` to the `container` CI job in
  .github/workflows/ci.yml, after `docker compose up -d --wait`, and upload its output.
- [X] T042 [US4] Write the "Networks" section of infra/compose/README.md: the table from
  contracts/compose-stack.md#networks and the four rules for later features. Mark the
  orchestrator-to-worker path as decided by the sandbox feature (Constitution IV.4 – IV.5).
- [X] T043 [US4] Run `docker compose up --build -d --wait` and
  `node infra/compose/verify-stack.mjs`; every check passes.

- [X] T043a [US4] Extend infra/compose/verify-stack.mjs with the health timing and recovery checks
  from contracts/compose-stack.md#verification (analysis G1):
  - time `docker compose up -d --wait` until `web` is healthy: ≤ 30 s (SC-006)
  - `docker compose kill -s SIGKILL web`: running and healthy again within 30 s (FR-017)
  - `docker compose pause web`: health status `unhealthy` within 40 s, then `docker compose
    unpause web` (SC-006)
  Confirm the checks pass locally; T041's CI step runs the whole script.
  Done differently (measured): a crash is the server process exiting inside the container (`kill`
  is treated as a deliberate stop, so no restart), and a hang is `SIGSTOP` from the host (`pause`
  marks the container unhealthy without probing). The health check moved to 5 s / 2 s because
  10 s / 3 s took 44 s to report a hang.
**Checkpoint**: network layout in place and verified.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [ ] T044 [P] Finish infra/compose/README.md:
  - prerequisites (Docker Desktop 4.98+ with WSL2, or Docker Engine 29+)
  - health (`docker compose ps`), logs and what each access log field means
  - expected startup warnings (HTTP/2 and HTTP/3 skipped without TLS; admin endpoint disabled)
  - troubleshooting on Windows: Docker Desktop not running, port busy (`SF_WEB_PORT`), Git Bash
    path conversion (`MSYS_NO_PATHCONV=1`), CRLF checkouts
  - the scan exceptions process (.trivyignore.yaml)
  - why `web` has no OpenTelemetry yet: Article VII item 5 (constitution v1.0.2, ADR-0005)
  - a hung container (`unhealthy` in `docker compose ps`) is not restarted by Docker; restart it
    with `docker compose restart web` (spec edge case)
  Constitution VII.4.
- [ ] T045 [P] Update apps/web/README.md:
  - the policy source location (apps/web/security/policy.json) and the rule that the preview
    server, the build and the container all derive from it
  - a "Run in Docker" section linking infra/compose/README.md
  - replace the "production hosting must also send the header" note with a pointer to the
    container
- [ ] T046 Create specs/002-local-compose-stack/checklists/definition-of-done.md with Constitution
  X.1–X.7 and evidence links: the CI `container` run, the Trivy report, the Playwright report,
  reproducibility and network check outputs. Include the T031 drift results, the T032 LAN
  result and the T036 negative-gate run URLs, plus a quickstart run record (SC-001 timings: first
  build and a warm start on the reference laptop).
- [ ] T047 Finalize docs/adr/0006-local-compose-stack.md: set the status to "Accepted" once the
  project owner approves, and fill in the measured results (Trivy baseline, reproducibility,
  network checks).
- [ ] T048 Run the full gate and record results in specs/002-local-compose-stack/checklists/definition-of-done.md:
  - `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm contracts:check`, `pnpm test`
  - `pnpm --filter web e2e` (preview, both browsers)
  - `docker compose up --build -d --wait`
  - `pnpm --filter web e2e:container`
  - `node infra/compose/verify-stack.mjs`
  - `node infra/compose/check-access-log.mjs`
  - `docker compose down`

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: none. T001 first (ADR before code, Constitution I.4); T002–T006a in
  parallel.
- **Foundational (Phase 2)**: after Setup. T007 → T008 → T009 → T010 → T011; T012 is
  independent of T007–T011.
- **US1 (Phase 3)**: after Phase 2 (needs T012). T013 first; T014 → T015 → T016 → T016a → T017 →
  T018 → T019 → T020; T021 any time after T018.
- **US2 (Phase 4)**: after US1 (it hardens and extends the US1 image and Caddyfile). T022–T025
  in parallel first; then T026 → T027 → T028 → T029 → T030 → T031; T032 after T029.
- **US3 (Phase 5)**: after US2 (the CI job runs the US2 tests and log checks). T033 and T034 in
  parallel; then T035 → T035a → T036 → T037; T038 last.
- **US4 (Phase 6)**: after US1 for the stack and after T025 for the script file. It can run
  before or alongside US3; T041 needs T035. T039 → T040 → T041 → T042 → T043 → T043a.
- **Polish (Phase 7)**: after all stories. T044 and T045 in parallel; T046 needs the evidence
  from T031, T032, T036 and T043; T047 → T048.

### User story dependencies

```text
Setup → Foundational → US1 (MVP) → US2 → US3
                         └────────────→ US4 (needs US1; its CI step needs US3's T035)
```

- **US1** is the MVP: on its own it satisfies "runs in Compose" for feature 001 locally.
- **US2** builds on the US1 container (same Dockerfile, Caddyfile and compose.yaml files, so it
  is sequential by file, not by value).
- **US3** needs US2's checks to gate on.
- **US4** only touches compose.yaml networks, the verification script and docs.

### Within each story

- Tests or check scripts first; confirm they fail.
- Build files (Dockerfile → Caddyfile → compose.yaml) in that order; they share files, so these
  tasks are not [P].
- Verify against the running stack before the checkpoint.

## Parallel Examples

### Setup

```text
T002 .dockerignore | T003 .gitattributes | T004 .env.example | T005 .trivyignore.yaml | T006 dependabot.yml | T006a CODEOWNERS
```

### User Story 2 (tests first)

```text
T022 security-headers.spec.ts | T023 csp.spec.ts | T024 policy.test.ts (Caddyfile imports) | T025 verify-stack.mjs (runtime checks)
```

### User Story 3 (check scripts)

```text
T033 check-access-log.mjs | T034 check-reproducible.mjs
```

### Polish

```text
T044 infra/compose/README.md | T045 apps/web/README.md
```

## Implementation Strategy

### MVP first (US1)

1. Phase 1 and Phase 2.
2. Phase 3 (US1): the editor runs via `docker compose up` and the existing suites pass against
   it.
3. **Stop and validate** with the US1 independent test.

### Incremental delivery

1. US1: editor in Compose (MVP).
2. US2: security headers from one source, least privilege, JSON logs.
3. US3: required CI job with scan, reproducibility and evidence; clears feature 001's item.
4. US4: networks for later services.
5. Polish: docs, ADR acceptance, DoD.

## Notes

- [P] = different files, no dependency on unfinished tasks.
- The Dockerfile, Caddyfile and compose.yaml are edited by several stories in sequence; never
  edit them in parallel.
- Don't commit the `.env` file; only `.env.example`.
- Stop at each checkpoint to validate the story on its own.
