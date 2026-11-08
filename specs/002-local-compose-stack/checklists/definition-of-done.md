# Definition of Done: Local Docker Compose Stack (first slice)

**Feature**: `specs/002-local-compose-stack` · **Constitution**: Article X (v1.0.2)

> Started in Phase 4 to record evidence as it is produced. T046 completes this checklist with items
> X.1 – X.7 and the CI evidence links.

## Evidence log

### T031 — policy drift is detected (SC-004)

Run 2026-11-06 on the primary Windows machine (Docker Desktop 4.98, stack on `127.0.0.1:8090`).
One deliberate mismatch per place the policy is sent; every edit was reverted afterwards (files
compared byte for byte with copies taken before the test).

| #   | Mismatch                                                                                                | Caught by                                     | Result                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | `Referrer-Policy` changed in `apps/web/security/policy.json`, container not rebuilt                      | `security-headers.spec.ts` (container)        | [x] Failed, naming the header and path: `Referrer-Policy on /` (expected `same-origin`, got `no-referrer`) |
| 2a  | Generated `security-headers.caddy` hand-edited in a scratch image (`X-Frame-Options "SAMEORIGIN"`)      | `security-headers.spec.ts` (scratch container on 8091) | [x] Failed: `X-Frame-Options on /health/live` and `on /` (expected `DENY`)            |
| 2b  | `import security_headers` removed from `handle_errors` in `apps/web/deploy/Caddyfile`                   | `policy.test.ts` (T024)                       | [x] Failed: "handle_errors does not import security_headers"                              |
| 3   | Meta policy hard-coded in `apps/web/vite.config.ts` (`default-src *`)                                   | `csp.spec.ts` (T023, preview)                 | [x] Failed                                                                                |

Note: the task text expected step 2 (a hand-edited snippet) to fail T024's unit test. The unit test
checks the Caddyfile imports and renders the snippet from source, so a hand-edited snippet inside
an image is caught by the container header spec instead (2a); a removed import is caught by T024
(2b). `policy.test.ts` also contains an automated negative test for removed imports.

### T032 — not reachable from other machines (SC-005)

Run 2026-11-06 on the primary Windows machine, stack published on port 8090.

- [x] **Automated check on this machine**: connections to the machine's own network addresses
      failed: `192.168.1.4:8090` (LAN) and `172.28.144.1:8090` (WSL virtual adapter) were not
      reachable, while `127.0.0.1:8090` was. Windows lists a single listener on
      `127.0.0.1:8090`. `infra/compose/verify-stack.mjs` confirms the container's port is
      published on `127.0.0.1` only.
- [ ] **From another device on the same network** (manual): open `http://192.168.1.4:8090` from a
      phone or another computer and confirm the connection is refused or times out. Pending: needs
      a second device.

### T036 — CI gates (FR-020, FR-021)

Runs on 2026-11-08 (pull requests into `main`; results read from the PR Checks pages by the project
owner, shared as screenshots):

| PR | Branch (head) | Purpose | Result |
| --- | --- | --- | --- |
| [#2](https://github.com/omdhamane/SchemaForge/pull/2/checks) | `002-local-compose-stack` (`2e776cd`) | Real feature | [x] `container` job **passed**; format/lint/build, E2E and Perf passed. **Dependency scans failed** (see below) |
| [#3](https://github.com/omdhamane/SchemaForge/pull/3/checks) | `scratch/002-gate-vulnerable-base` (`9125df2`) | Base image `caddy:2.7.6-alpine` (77 HIGH/CRITICAL with a fix, measured locally) | [x] `container` job **failed**, as intended; other jobs as on #2 |
| [#4](https://github.com/omdhamane/SchemaForge/pull/4/checks) | `scratch/002-gate-stale-lockfile` (`b1e55f6`) | `pnpm-lock.yaml` no longer matches `apps/web/package.json` | [x] **Failed one job earlier than the task assumed**: the `quality` job fails (it also runs `pnpm install --frozen-lockfile`), so `container`, E2E and Perf are skipped. Locally, `docker build` of this commit fails at `RUN pnpm install --frozen-lockfile` |

Step-level detail: the screenshots show job results. The failing steps for #3 (Trivy gate) and #4
(`pnpm install --frozen-lockfile`) match the local reproductions; their CI logs were not inspected.
The scratch branches were deleted afterwards (closing PRs #3 and #4).

**Dependency scans (pre-existing, not caused by feature 002)**: the `security` job fails on all
three PRs. `pnpm audit --audit-level high` passes locally; so the failing step is most likely the
OSV scanner, which fails on any severity (the CI log was not inspected). The OSV database lists two advisories in development-only packages:
`deepmerge@4.3.1` (GHSA-gcqx-w48m-w2h4, low, via the shadcn CLI, no fixed version) and
`minimatch@10.2.6` (GHSA-g3hv-75wg-m249, moderate, via ESLint, fixed in 11.0.1). Feature 002
changed no dependencies (only an `e2e:container` script in `apps/web/package.json`); the same two
advisories were recorded in feature 001's quickstart run.

**Fixed (2026-11-08)**: reproduced locally with `ghcr.io/google/osv-scanner:v2.0.2` (exit 1 on
exactly these two findings out of 716 packages). `minimatch` is forced to 11.0.5 by a documented
override in `pnpm-workspace.yaml` (ESLint 10.14.0, the latest, still asks for ^10.2.6); ESLint's
resolved config was byte-identical for five sample files before and after, with the same 163
files linted and 0 errors. `deepmerge` has no fixed release; it is accepted in
`osv-scanner.toml` with a reason and `ignoreUntil = 2027-02-08` (used only by the shadcn CLI, not
in the editor bundle). After the fix the OSV scanner reports "No issues found" (exit 0) and
`pnpm audit --audit-level high` passes. Pending: the CI run on PR #2 with these changes.

### T039 – T043a — networks, health timing and recovery (FR-017, FR-018, SC-006, SC-007)

Run 2026-11-08 on the primary Windows machine, after deleting the `schemaforge/web:local` image
(fresh-clone state; `docker compose up --build -d --wait` rebuilt it). `node infra/compose/verify-stack.mjs`:
21 of 21 checks passed.

- [x] Networks `schemaforge_edge`, `schemaforge_internal`, `schemaforge_sandbox` exist; internal and
      sandbox are `Internal: true`; `web` joins `edge` only; a probe on `edge` reaches `web:8080`.
- [x] Egress: with a positive control from `edge` (`example.com` by IP, with a Host header),
      probes on `internal` and `sandbox` cannot reach it. (1.1.1.1 is blocked on this network even
      for the host, so it cannot serve as the target.)
- [x] Sandbox cannot reach a service on internal (probe listener at its internal IP, after a
      positive control from inside `internal`).
- [x] Startup: healthy in 6.0 s. Crash (server process exits): restarted and healthy in 5.8 s.
      Hang (`SIGSTOP`): unhealthy in 19.0 s, healthy again 5.7 s after `SIGCONT`.

Findings that changed the plan (recorded in the contract and research R9):
- With the planned health check (10 s interval, 3 s timeout) a hang took **44 s** to show as
  unhealthy, missing SC-006 (30 s). Now 5 s / 2 s: 19 – 22 s.
- `docker compose kill` does not trigger `restart: unless-stopped` (Docker treats it as a deliberate
  stop), and `docker compose pause` marks the container unhealthy instantly without probing. The
  checks simulate a crash and a hang instead.
- Compose only creates networks a service uses; two `scale: 0` anchor services create `internal`
  and `sandbox` until real services join them.
