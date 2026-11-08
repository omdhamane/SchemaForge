# Implementation Plan: Local Docker Compose Stack (first slice)

**Branch**: `002-local-compose-stack` | **Date**: 2026-11-06 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/002-local-compose-stack/spec.md`

## Summary

Add a root `compose.yaml` whose single `web` service serves the feature 001 editor's production
build from a hardened Caddy container:

- non-root, read-only root filesystem, all capabilities dropped, no-new-privileges;
- published on `127.0.0.1` only;
- health endpoints and JSON access logs with a correlation ID.

The editor's Content-Security-Policy and security headers move into one source file,
`apps/web/security/policy.json`. Vite (meta tag and preview headers) and the image build (a
generated Caddy snippet) both derive from it, and tests check every place against it. The stack
defines `edge`, `internal` and `sandbox` networks; the last two have no outside access. A new,
required CI job builds the image (pinned digests, frozen lockfile), scans it with Trivy, checks
reproducibility and network isolation, and runs the existing Chromium e2e and accessibility suites
against the container. Its passing run clears feature 001's "Compose verification pending" item.

The risky parts were prototyped during planning (research R1, R4, R5, R8):

- Caddy runs under every restriction.
- It removes `Server`, sets headers on errors and filters logs as required.
- The base image has 0 high/critical findings with a fix.

## Technical Context

**Language/Version**: TypeScript 5.9 (policy module, tests; Node 24 LTS); Caddyfile; Dockerfile;
Compose specification; Node.js 24 ES modules for the network check script

**Primary Dependencies**: Caddy 2.11 (`caddy:2.11.9-alpine`, digest-pinned) at runtime;
`node:24.22.2-alpine` (digest-pinned) for the build stage; existing pnpm 10.34.9 workspace; Trivy
(`aquasecurity/trivy-action`, SHA-pinned) in CI. No new npm dependencies.

**Storage**: N/A (no data; the editor still saves to local files in the browser)

**Testing**: Vitest (policy unit tests); Playwright + axe-core (existing suites plus new
`security-headers.spec.ts`, run against preview and container); `infra/compose/verify-stack.mjs`
(network isolation and runtime hardening); Trivy (image scan); CI checksum comparison
(reproducibility)

**Target Platform**: Docker Desktop 4.98+ on Windows 11 (WSL2 backend), Docker Engine 29+ on
Linux (GitHub Actions `ubuntu-latest`); browsers as in feature 001

**Project Type**: Infrastructure for a web application (container image + local orchestration)
around the existing `apps/web`

**Performance Goals**: first build plus start ≤ 5 min, later starts ≤ 30 s (SC-001); healthy within
30 s; unhealthy within about 30 s of a failure (SC-006). Editor performance as in feature 001;
static serving adds no measurable latency.

**Constraints**:
- No `'unsafe-inline'` or `'unsafe-eval'`.
- No secrets; no host Node needed for the stack.
- Loopback-only publishing; read-only root filesystem.
- No new runtime infrastructure beyond Compose and the web server (IX.1, ADR-0006).

**Scale/Scope**: one service, three networks, one CI job; about 15 new or changed files

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Article | Requirement                                                     | How this plan satisfies it                                                                                          | Status |
| ------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------ |
| I.1–I.3 | Spec → plan → tasks; spec approved; clarifications recorded     | Spec with Clarifications session 2026-11-06; checklist 16/16                                                        | Pass   |
| I.4     | Deviations recorded as ADR before merge                          | ADR-0006 (Caddy, single policy source, network layout) is drafted first (T001) and accepted before merge (T047) | Pass   |
| II.1    | Each service owns its Dockerfile                                 | `apps/web/Dockerfile` lives with the app; `compose.yaml` only wires it                                              | Pass   |
| II.2–II.5 | Boundaries, no shared DBs or source                            | No services or data stores added                                                                                     | N/A    |
| III     | Contracts and versioning                                         | No API or event contracts change; the HTTP surface and stack layout are documented contracts in this feature         | Pass   |
| IV.4–IV.5 | Sandbox isolation                                              | `sandbox` network: `internal: true`, no route to `internal`; worker hardening is left to the sandbox feature (research R12) | Pass |
| IV.7    | No committed secrets; `.env.example` documents keys              | No secrets; `.env.example` lists `SF_WEB_PORT`                                                                       | Pass   |
| IV.8    | ASVS L2 baseline; images scanned in CI                           | Strict CSP and headers; Trivy gate on high/critical with a fix                                                       | Pass   |
| V.5     | Every user journey has an e2e test                               | US-1/US-3: existing suites against the container; US-2: `security-headers.spec.ts`; US-4: `verify-stack.mjs`     | Pass   |
| V.6     | Security features include negative tests                         | Drift (mismatch detected), invalid `X-Request-ID`, missing path, internal/sandbox egress, LAN access (manual)        | Pass   |
| V.7     | PR gates include scans                                           | `container` job is a required check                                                                                  | Pass   |
| V.8     | Evidence for claims                                              | Scan, Playwright, checksum and network reports uploaded as artifacts                                                 | Pass   |
| VI      | Coding standards                                                 | Prettier, ESLint and TypeScript strict apply to the new TS and MJS files; `hadolint` (Dockerfile) and `docker compose config -q` run in the `container` CI job | Pass |
| VII.1   | `/health/live`, `/health/ready`                                  | Both served; the Compose health check uses `/health/ready`                                                           | Pass   |
| VII.2   | JSON logs with `correlationId`; redaction                        | Caddy JSON access log; `correlationId` from a validated `X-Request-ID`; query strings and headers removed            | Pass   |
| VII.3   | OpenTelemetry traces and metrics                                 | The `web` container is a static edge component: exempt from VII.3 under Article VII item 5 (constitution v1.0.2, ADR-0005) until a collector exists | Pass   |
| VII.4   | README documents env vars and migrations                         | Compose README: `SF_WEB_PORT`; no migrations                                                                         | Pass   |
| VIII    | WCAG 2.2 AA                                                      | Editor unchanged; axe suites run against the container                                                               | Pass   |
| IX.1    | New infrastructure needs an ADR                                  | Compose is required by X.7; Caddy and the network layout are recorded in ADR-0006                                    | Pass   |
| IX.2    | One well-understood solution                                     | One web server, one scanner, one compose file                                                                         | Pass   |
| X.1–X.7 | Definition of Done                                               | Feature DoD checklist; this feature runs in Compose by definition; clears feature 001's X.7 item                    | Pass   |

**Gate result (pre-research)**: pass. (Initially VII.3 was set aside by a feature ADR;
`/speckit-analyze` finding C1 showed an ADR cannot do that, so the owner amended the
constitution to v1.0.2, adding Article VII item 5. See ADR-0005.)
**Gate result (post-design)**: pass. The design adds no services, data stores or brokers, and
needs no exemption outside the constitution.

## Project Structure

### Documentation (this feature)

```text
specs/002-local-compose-stack/
├── plan.md              # This file
├── research.md          # Phase 0 (R1–R12)
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   ├── http-surface.md            # Endpoints, headers, access log
│   ├── compose-stack.md           # Commands, settings, service, networks, verification
│   └── security-policy-source.md  # policy.json shape, module API, drift checks
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks; not created here)
```

### Source Code (repository root)

```text
compose.yaml                         # NEW: project "schemaforge", service web, networks edge/internal/sandbox
.env.example                         # NEW: SF_WEB_PORT=8080 (optional)
.dockerignore                        # NEW: node_modules, dist, coverage, test-results, .git, .env*
.gitattributes                       # CHANGED: LF for Dockerfile, Caddyfile, *.caddy, compose.yaml, *.sh
.trivyignore.yaml                    # NEW: empty exception list (statement + expired_at per entry)
.github/workflows/ci.yml             # CHANGED: new required `container` job
.github/dependabot.yml               # NEW or CHANGED: docker ecosystem for base image digests

apps/web/
├── Dockerfile                       # NEW: build (node, frozen lockfile) → runtime (caddy, user 10001)
├── deploy/
│   └── Caddyfile                    # NEW: site :8080, health, caching, log filter, imports security snippet
├── security/
│   ├── policy.json                  # NEW: single source of truth (CSP + headers)
│   ├── policy.ts                    # NEW: contentSecurityPolicy(), securityHeaders(), renderCaddySnippet()
│   └── render-caddy-snippet.ts      # NEW: CLI used by the image build to write security-headers.caddy
├── vite.config.ts                   # CHANGED: meta tag + preview headers from policy.ts
├── playwright.container.config.ts   # NEW: base config against 127.0.0.1:${SF_WEB_PORT:-8080}, project "container", no webServer
├── package.json                     # CHANGED: e2e:container script
├── README.md                        # CHANGED: link to the Compose README; CSP source location
└── tests/
    ├── unit/security/policy.test.ts       # NEW: forms, unsafe keywords, snippet, Caddyfile imports
    └── e2e/security-headers.spec.ts       # NEW: headers per path vs. policy source (preview + container)

infra/compose/
├── README.md                        # NEW: start/stop/rebuild/port/logs/health/networks/troubleshooting
└── verify-stack.mjs              # NEW: network isolation, loopback binding, runtime hardening checks

docs/adr/0006-local-compose-stack.md # NEW: Caddy, single policy source, network layout
.hadolint.yaml                       # NEW: hadolint settings (no ignores)
specs/001-visual-schema-editor/checklists/definition-of-done.md  # CHANGED at the end: Compose item checked
```

**Structure Decision**: the image belongs to `apps/web` (Constitution II.1: the app owns its
Dockerfile). The policy source sits beside the code that uses it (only `apps/web` does, so no
shared package yet, per IX.2). Stack-wide files (`compose.yaml`, `.env.example`, ignore files)
are at the root so `docker compose up` works from there, and stack-level tooling and docs live
in `infra/compose/`, where later services' Compose documentation will also go.

## Implementation Notes

- **Order** (each step test-first where a test applies):
  1. Policy source and module, with unit tests; switch `vite.config.ts` to it (existing e2e must
     still pass).
  2. `security-headers.spec.ts` against the preview server.
  3. Dockerfile and Caddyfile.
  4. `compose.yaml`.
  5. The container Playwright config and `e2e:container`.
  6. `verify-stack.mjs`.
  7. The CI `container` job and Trivy.
  8. Docs and ADR-0006.
  9. Clear feature 001's item.
- **Git Bash on Windows** rewrites absolute container paths (`/tmp`) in `docker run`. Scripts
  run through Node (`verify-stack.mjs`), not Bash. The README notes `MSYS_NO_PATHCONV=1` for
  manual `docker run` commands.
- **Preview server headers**: moving all security headers into `vite preview` (FR-007) also
  covers the existing e2e job. `Cross-Origin-Opener-Policy: same-origin` does not affect the File
  System Access fake or file downloads.
- **Expected startup warnings**: Caddy logs that HTTP/2 and HTTP/3 are skipped without TLS and
  that the admin endpoint is disabled. Both are expected and documented in the Compose README.

## Complexity Tracking

No constitution violations to justify. The VII.3 scope question is settled by Article VII item 5
(constitution v1.0.2, ADR-0005).
