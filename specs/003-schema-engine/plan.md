# Implementation Plan: Schema Engine and PostgreSQL SQL Export

**Branch**: `003-schema-engine` | **Date**: 2026-11-08 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/003-schema-engine/spec.md`

## Summary

A user clicks **Generate SQL** in the editor and gets a deterministic PostgreSQL 17 DDL script to
preview, copy and download. Models with validation errors are refused with every issue.

The editor calls the API gateway through the web container's same-origin `/api` proxy. The
gateway is a thin Node/Fastify router: size and rate limits, timeouts, correlation IDs. It
forwards the raw document to a new Python/FastAPI schema engine on the internal network. The
engine:

- parses documents with the editor's exact rules;
- validates them with the shared catalogue (parity checked against the shared fixtures);
- generates SQL by the rules in [contracts/sql-generation.md](contracts/sql-generation.md),
  checked against committed golden files.

The engine never executes SQL. CI applies every golden file to a disposable PostgreSQL 17.

The local stack gains the gateway, the engine and an OpenTelemetry collector:

- the gateway authenticates to the engine with a token the engine writes fresh at every start to
  a shared volume, so there is no secret;
- a new internal `telemetry` network lets the web container send telemetry without joining
  `internal`.

## Technical Context

**Language/Version**:

- Python 3.13 (schema engine, managed by `uv`)
- Node.js 24 + TypeScript 5 strict (API gateway, editor changes)

**Primary Dependencies**:

- Engine: FastAPI, Uvicorn, Pydantic v2, `jsonschema`, OpenTelemetry SDK
- Gateway: Fastify 5, `@fastify/rate-limit`, pino, OpenTelemetry Node SDK
- Editor: `openapi-typescript` + `openapi-fetch` (generated client)
- Stack: OpenTelemetry Collector contrib, digest-pinned

**Storage**: N/A. The services are stateless; nothing is stored server-side. The only volume
(`service-identity`) holds the current per-start token.

**Testing**:

- Engine: pytest (+ `pytest-cov`, `openapi-core`), ruff, `mypy --strict`
- Gateway and editor: Vitest
- Editor journeys: Playwright (e2e + axe), including `e2e:container` against the stack
- CI `sql-golden` job: PostgreSQL 17 service container
- `verify-stack.mjs` for stack properties

**Target Platform**: Linux containers on Docker Compose v2 (Docker Desktop on Windows/macOS,
Docker Engine on Linux and CI). Editor: current Chromium and Firefox, as in feature 001.

**Project Type**: web application. A monorepo with one SPA, two new services and shared contracts.

**Performance Goals**:

- 100 tables / 1,000 columns: preview within 1 s, p95, end to end (SC-001)
- Fixtures: within 300 ms (SC-001)
- Engine budget for the perf fixture: ≤ 300 ms of server time, leaving room for transfer and
  rendering

**Constraints**:

- Deterministic byte-identical output (V.3)
- No SQL execution and no database driver in the engine (IV.3)
- 10 MB document limit; gateway engine timeout 5 s; editor timeout 8 s (SC-005)
- No CSP weakening (`connect-src 'self'` unchanged)
- No secrets
- Hardening as in feature 002; images pass the HIGH/CRITICAL gate

**Scale/Scope**: single local user; ~60 requests/minute rate limit per client. 2 endpoints,
3 new containers, 1 new network, 1 volume. About 30 rules from the catalogue are re-implemented
in Python, plus 1 new rule (SF-V006).

All Technical Context items are resolved; [research.md](research.md) records the decisions
(R1 – R14).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Article | Requirement | Pre-research | Post-design | Evidence |
|---|---|---|---|---|
| I.1 – I.2 | spec/plan/tasks; requirement IDs | ✅ spec approved with clarifications | ✅ | contracts cite FR/SC IDs |
| I.3 | analyze before implement | ⏳ after `/speckit-tasks` | ⏳ | — |
| I.4 | deviations as ADRs | ✅ | ✅ | ADR-0007 identity, ADR-0008 collector, ADR-0009 CI PostgreSQL; catalogue change SF-V006 recorded (R14) |
| II.1 | ownership, own Dockerfile/contract/tests | ✅ | ✅ | `services/api-gateway`, `services/schema-engine`; CODEOWNERS entries |
| II.2 – II.3 | no shared DB; no source imports across services | ✅ | ✅ | only `packages/contracts` shared; Python reads fixtures/schema files, not TS code |
| II.4 | gateway without business logic | ✅ | ✅ | forwards raw bytes; pass-through tests ([api.md](contracts/api.md)) |
| III.1 – III.2 | `/api/v1`, OpenAPI 3.1 | ✅ | ✅ | [schema-engine.v1.yaml](../../packages/contracts/openapi/schema-engine.v1.yaml) |
| III.3 | canonical schema is the source of truth | ✅ | ✅ | engine validates against the same `canonical-schema.v1.json`; Pydantic models generated from it |
| III.4 | generated clients, drift fails CI | ✅ | ✅ | `openapi-typescript`; `contracts:check` |
| III.6 | error envelope; 422 validation | ✅ | ✅ | `MODEL_INVALID`, `DOCUMENT_REFUSED` |
| IV.1 | service identity, own authorization | ✅ (Q1) | ✅ | per-start token, constant-time check, 401 tests; the engine authorizes only the gateway's identity |
| IV.3 | never execute untrusted SQL | ✅ | ✅ | no driver (lockfile test); CI database is disposable and runs committed goldens only (ADR-0009) |
| IV.7 | no committed secrets | ✅ | ✅ | token generated at runtime; nothing in `.env.example` |
| IV.8 | scans | ✅ | ✅ | Trivy gate on 3 images (measured clean with stripped runtimes, R10); OSV covers `uv.lock` |
| V.1 – V.3 | test-first; 80 %; golden + deterministic DDL | ✅ | ✅ | goldens per error-free fixture; 100-run property test |
| V.4 | contract tests | ✅ | ✅ | engine + gateway against OpenAPI |
| V.5 | e2e per journey | ✅ | ✅ | US-1/2 in `e2e:container`; US-3 in preview e2e + container; US-4 parity suite; US-5 verify-stack |
| V.6 | negative security tests | ✅ | ✅ | identity missing/old, injection names, oversize, timeout, rate limit, engine isolation |
| V.8 | recorded evidence | ✅ | ✅ | quickstart-run checklist, CI artifacts |
| VI.1, VI.3 | TS strict; Ruff, mypy strict, Pydantic v2 boundaries | ✅ | ✅ | R1, R2 |
| VII.1 – VII.4 | health, JSON logs, OTel, READMEs | ✅ (Q2) | ✅ | [compose-stack.md](contracts/compose-stack.md) |
| VII.5 | web brought under VII.3 by the collector feature | ✅ | ✅ | Caddy tracing + metrics via `telemetry` network |
| VIII.1 – VIII.3 | WCAG 2.2 AA, keyboard, tokens | ✅ | ✅ | [editor-sql-export.md](contracts/editor-sql-export.md); axe in e2e |
| IX.1 | new infra needs an ADR | ✅ | ✅ | collector (ADR-0008); CI PostgreSQL (ADR-0009). Gateway and engine are planned services, not infrastructure |
| IX.2 | vertical slice | ✅ | ✅ | one dialect, two endpoints, end to end |
| X.7 | runs in Compose | ✅ | ✅ | quickstart §3 – §7 |

**Result**: PASS before research and after design. No violations; Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/003-schema-engine/
├── plan.md               # This file
├── research.md           # Phase 0 (R1 – R14)
├── data-model.md         # Phase 1
├── quickstart.md         # Phase 1
├── contracts/
│   ├── api.md                # HTTP behaviour, status codes, limits, logs
│   ├── sql-generation.md     # DDL rules and worked example
│   ├── document-parsing.md   # parsing parity with the editor
│   ├── compose-stack.md      # services, networks, identity, telemetry, stack checks
│   └── editor-sql-export.md  # command, dialog states, download
├── checklists/requirements.md
└── tasks.md              # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
services/
├── schema-engine/                 # Python 3.13, FastAPI (new)
│   ├── pyproject.toml, uv.lock
│   ├── Dockerfile                 # uv build stage → python:3.13-alpine runtime, pip removed
│   ├── README.md                  # env vars, run, test (VII.4)
│   ├── src/schema_engine/
│   │   ├── api/                   # FastAPI app, routes, auth dependency, error envelope, health
│   │   ├── document/              # parse pipeline (contracts/document-parsing.md)
│   │   ├── model/                 # generated Pydantic models (do not edit)
│   │   ├── validation/            # catalogue rules, naming derivation, text helpers (R6)
│   │   ├── sqlgen/                # ordering, quoting, rendering (contracts/sql-generation.md)
│   │   ├── identity.py            # per-start token write + compare
│   │   └── telemetry.py, logging.py
│   └── tests/
│       ├── unit/                  # rules, naming, ordering, quoting, defaults
│       ├── parity/                # reads packages/contracts/fixtures directly
│       ├── golden/                # fixture → packages/contracts/fixtures/sql/v1
│       ├── contract/              # responses vs OpenAPI
│       └── security/              # identity, injection, oversize, no-driver, log redaction
└── api-gateway/                   # Node 24, Fastify, TypeScript (new, pnpm workspace member)
    ├── package.json, tsconfig.json
    ├── Dockerfile                 # pnpm build stage → node:24-alpine runtime, npm/corepack removed
    ├── README.md
    ├── src/                       # server, engine proxy, identity reader, limits, correlation, health, telemetry
    └── tests/                     # unit, contract (stub engine), pass-through, limits

apps/web/
├── src/app/sqlExport/             # request helper, state mapping, file name
├── src/app/registerSqlCommands.ts # sql.generate command
├── src/components/dialogs/SqlExportDialog.tsx
├── src/lib/api/                   # client.ts wrapper + generated/ (openapi-typescript, do not edit)
├── playwright.services.config.ts  # e2e against natively started engine + gateway
├── deploy/Caddyfile               # + /api reverse proxy, tracing, metrics listener
├── vite.config.ts                 # + /api proxy for dev and preview
└── tests/ and e2e/                # unit + e2e/a11y for US-1 – US-3

packages/contracts/
├── openapi/schema-engine.v1.yaml  # moved from specs/003-schema-engine/contracts/ (T009)
├── fixtures/canonical-schema/v1/  # + new fixtures (data-model §7)
├── fixtures/sql/v1/               # golden SQL (new)
└── scripts/                       # + client/model generation, drift check

infra/
├── otel/collector.yaml            # collector pipeline (new)
├── compose/verify-stack.mjs       # + new checks
└── sql/verify-goldens.mjs         # pnpm sql:verify / CI sql-golden

compose.yaml                       # + api-gateway, schema-engine, otel-collector; telemetry network;
                                   #   service-identity volume; internal-anchor removed
.github/workflows/ci.yml           # + engine job, gateway in node jobs, sql-golden job, container job covers 3 images
docs/adr/0007-*.md, 0008-*.md, 0009-*.md
specs/001-visual-schema-editor/contracts/validation-rules.md   # + SF-V006, SF-V040 NUL (R14)
apps/web/src/domain/validation/    # + SF-V006 rule and V040 change (parity)
pnpm-workspace.yaml                # + "services/*"
CODEOWNERS                         # + /services/api-gateway/, /services/schema-engine/
```

**Structure Decision**: the README's planned layout, with two new service directories under
`services/`. The gateway is a pnpm workspace member. The engine is a standalone `uv` project that
reads `packages/contracts` files at test time and copies the schema into its image at build time.
Editor changes follow feature 001's layout (`src/app`, `src/components/dialogs`) plus the generated client.

## Phasing (input for `/speckit-tasks`)

1. **Setup**: workspace entries, service skeletons, CODEOWNERS, ADR drafts 0007 – 0009, CI jobs
   stubbed.
2. **Foundation**:
   - contracts: OpenAPI, generated client and models, drift check;
   - engine document parsing with parity tests.
3. **US-4 parity** (engine validation and naming): blocks US-1/US-2. Includes SF-V006 in both
   engines.
4. **US-1 / US-2 generation**: goldens, ordering, quoting, refusal, determinism;
   `sql:verify` and CI `sql-golden`.
5. **API**: engine endpoints and identity; gateway limits, pass-through, correlation; contract
   tests.
6. **Editor**: command, dialog, copy and download; US-3 unavailable state with the Vite proxy.
7. **US-5 stack**: Dockerfiles, compose, telemetry network and collector, Caddy proxy and
   telemetry, verify-stack, container CI job.
8. **Polish**: performance run (SC-001), READMEs, `.env.example`, quickstart run, ADR acceptance.

## Risks

| Risk | Mitigation |
|---|---|
| Parity drift in edge cases (Unicode, number handling) | explicit rules in R5/R6 and [document-parsing.md](contracts/document-parsing.md); every new edge case becomes a shared fixture run by both engines |
| Caddy's OTLP exporter protocol or settings differ from expectations | collector listens on gRPC and HTTP; verified first in the US-5 phase; the fallback is metrics only for web, recorded in ADR-0008 |
| Image scan gate fails on future base updates | stripped runtimes (R10); Dependabot digest updates rerun the gate |
| 100-table generation slower than budget in Python | perf fixture timed in unit tests (≤ 300 ms engine time) before UI work |
| Identity file race at startup | gateway readiness requires a readable token; gateway re-reads on 401 |

## Decisions recorded during implementation

- **Session options are set, not assumed (T035a, review finding).** The script sets every
  session option its text depends on, directly after `BEGIN;`:
  `SET LOCAL standard_conforming_strings = on;` and `SET LOCAL client_encoding = 'UTF8';`.
  String defaults are emitted exactly as written. Without the first line, a server or role with
  `standard_conforming_strings = off` would read the allowed default `'\'';DROP TABLE customer;--'`
  as a string that ends early. `pnpm sql:verify` (and the CI `sql-golden` job) applies the
  fixture `valid/default-with-backslash` in a session started with that option off. The table is
  created, `customer` survives, and the default reads back as literal text. With the
  `SET LOCAL` line removed, the same check fails: PostgreSQL stops with a syntax error at the
  injected `;`.
- **`sql:verify` runs psql inside the pinned PostgreSQL 17 image**, locally and in CI, instead of
  a CI service container with the runner's (older) psql. Golden scripts already wrap themselves
  in one transaction, so they are applied without `--single-transaction`.

## Complexity Tracking

No Constitution violations to justify.
