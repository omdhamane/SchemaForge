# Implementation Plan: User Accounts and Server-Saved Projects (MVP 2)

**Branch**: `004-identity-projects` | **Date**: 2026-11-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/004-identity-projects/spec.md`

## Summary

Users sign up and sign in with an email and password. Signed in, they get a dashboard of their own
projects and can edit them in the editor. The server saves revisions with a revision check:
manually, and by autosave 3 s after the last edit. A stale save is refused with 409, and the user
chooses between reloading and saving a copy. Revisions can be listed and restored; a restore adds a
new revision. Local files keep working, signed in or not.

There are two new ASP.NET Core 10 services, each with its own PostgreSQL 17 container, network
and login roles:

- **identity-service**: accounts, sessions, throttling, token issuing.
- **project-service**: projects, revisions, document checks, owner authorization.

**Authentication** (research R4 – R5, R8):

- identity-service signs 15-minute ES256 access tokens with a key it creates at every start. It
  publishes the public key as a JWKS file on a read-only volume.
- The gateway checks the token before forwarding project requests, and project-service checks it
  again (FR-042).
- Renewal uses an HttpOnly, `SameSite=Strict` cookie limited to `/api/v1/auth`.
- The access token lives only in page memory.

**Service-to-service calls** keep ADR-0007's per-start credentials, one per callee (R9).

**Database credentials** are generated on the first start of each database volume and mounted
only where needed. Nothing secret is committed (R3).

The editor gains:

- a small History-API router;
- a session store and sign-in/sign-up pages;
- the dashboard;
- a server document source with an autosave state machine;
- conflict and revision UIs.

It loads server revisions through its existing parser (R12 – R13).

## Technical Context

**Language/Version**:

- C# 14 on .NET 10 LTS (identity-service, project-service)
- Node.js 24 + TypeScript 5 strict (gateway, editor)
- Python 3.13 (schema engine, unchanged)

**Primary Dependencies**:

- Services:
  - ASP.NET Core 10 minimal APIs
  - EF Core 10 + `Npgsql.EntityFrameworkCore.PostgreSQL`
  - `Microsoft.AspNetCore.Authentication.JwtBearer` (project-service);
    `Microsoft.IdentityModel.JsonWebTokens` (identity-service signing)
  - `JsonSchema.Net` (project-service document checks)
  - OpenTelemetry .NET: hosting, AspNetCore, HttpClient and Npgsql instrumentation, OTLP exporter
- Gateway: `jose` (new, JWT verification); Fastify 5 and `@fastify/rate-limit` (existing)
- Editor: no new runtime dependency. Clients are generated with `openapi-typescript` +
  `openapi-fetch` (existing).
- Stack: `postgres:17-alpine` and `mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled`, both
  pinned by digest.

**Storage**: PostgreSQL 17, one container and database per service ([data-model.md](data-model.md)).
Revisions are append-only, enforced by grants.

**Testing**:

- .NET: xUnit v3, coverlet, `Microsoft.AspNetCore.Mvc.Testing`, Testcontainers PostgreSQL
  (pinned 17 image), and an OpenAPI response validator.
- Gateway and editor: Vitest.
- Journeys: Playwright `e2e:container` + axe.
- Node scripts: `verify-stack.mjs` (extended) and `verify-isolation.mjs` (new).
- Playwright perf.

Details are in research R14.

**Target Platform**: Linux containers on Docker Compose v2.23+ (Docker Desktop on Windows/macOS,
Docker Engine in CI). Editor: current Chromium and Firefox.

**Project Type**: web application. A monorepo with one SPA, a gateway, three services
(engine + 2 new) and shared contracts.

**Performance Goals**:

- Autosave lands ≤ 5 s after the last edit, p95 (SC-004).
- A 100-table / 1,000-column project opens ≤ 2 s, p95 (SC-005).
- Server budgets:
  - save of the perf fixture ≤ 300 ms (document checks + insert);
  - open ≤ 300 ms (two requests).
- The sign-in hash takes about 100–200 ms by design (R6).

**Constraints**:

- Zero trust: service credential + user token checked in each service.
- Owner-only access, with 404 for other users' projects.
- No CSP change.
- No secrets and no `.env` needed.
- 10 MB document limit.
- Hardening as in 002/003, and images pass the HIGH/CRITICAL gate.
- The product never executes user SQL (IV.3). The new databases store documents as text and run
  only the service's own parameterized queries.

**Scale/Scope**:

- Local stack, a handful of users.
- Up to about 1,000 projects per user and unbounded revisions (paged 50 at a time).
- 5 identity and 9 project operations.
- 6 new Compose services (2 services, 2 databases, 2 one-shot migrators) from 3 new images.
- 2 new networks and 7 new volumes.
- 2 ADRs.

All Technical Context items are resolved; [research.md](research.md) records decisions R1 – R18.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Article | Requirement | Pre-research | Post-design | Evidence |
|---|---|---|---|---|
| I.1 – I.2 | spec/plan/tasks; requirement IDs | ✅ spec with 5 clarifications | ✅ | contracts cite FR/SC IDs |
| I.3 | analyze before implement | ⏳ after `/speckit-tasks` | ⏳ | — |
| I.4 | deviations as ADRs | ✅ | ✅ | ADR-0010 databases, ADR-0011 tokens and sessions (drafted in Setup) |
| II.1 | ownership: own code, data store, contract, Dockerfile, tests; CODEOWNERS | ✅ | ✅ | `services/identity-service`, `services/project-service`, their OpenAPI documents; CODEOWNERS entries `@omdhamane` |
| II.2 | no shared database | ✅ | ✅ | two containers, separate networks; verify-stack reachability checks (compose-stack §3.3) |
| II.3 | no source imports between services | ✅ | ✅ | no shared .NET library (R1); only `packages/contracts` files (schema, fixtures) are read |
| II.4 | gateway without business logic | ✅ | ✅ | route table, token signature check, limits, headers (R8); throttling and ownership live in the services |
| III.1 – III.2 | `/api/v1`, OpenAPI 3.1 | ✅ | ✅ | [identity.v1.yaml](contracts/openapi/identity.v1.yaml), [projects.v1.yaml](contracts/openapi/projects.v1.yaml) |
| III.3 | canonical schema is the source of truth | ✅ | ✅ | project-service validates against the same `canonical-schema.v1.json`; the OpenAPI document `$ref`s it |
| III.4 | generated clients; drift fails CI | ✅ | ✅ | editor clients via `contracts:generate`; `contracts:check` covers them |
| III.5 | event fields | n/a | n/a | no events in this feature |
| III.6 | error envelope; 409 conflicts; 422 validation | ✅ | ✅ | `REVISION_CONFLICT`, `PROJECT_ARCHIVED` = 409; `DOCUMENT_REFUSED`, `NAME_INVALID`, password and email errors = 422; `EMAIL_UNAVAILABLE` = 409 ([api.md](contracts/api.md)) |
| IV.1 | service identity; each service authorizes itself | ✅ | ✅ | per-start credentials per callee (R9); user token verified in project-service (R4) |
| IV.2 | authorization on every project read/write; client ID never proof | ✅ | ✅ | owner from `sub` only; `OwnerId` on every repository call; isolation suite (compose-stack §4) |
| IV.3 | never execute untrusted SQL | ✅ | ✅ | documents stored as text; services run only their own parameterized EF queries; no sandbox in scope |
| IV.7 | no committed secrets | ✅ | ✅ | database passwords generated per volume (R3); signing key and service tokens per start (R4, R9); verify-stack check 7 |
| IV.8 | ASVS L2; scans | ✅ | ✅ | PBKDF2 210k, common-password list, throttling, generic errors, `HttpOnly`/`SameSite=Strict` cookie (R5 – R7); Trivy on new images; OSV on `packages.lock.json` |
| V.1 – V.2 | test-first domain logic; 80 % | ✅ | ✅ | password, email, throttle and revision rules unit-first; coverlet floor in CI |
| V.3 | DDL goldens | n/a | n/a | no DDL generation change |
| V.4 | contract tests | ✅ | ✅ | services validate responses against OpenAPI; gateway route and header tests |
| V.5 | e2e per journey | ✅ | ✅ | US1 – US6 in `e2e:container`; US5 also in `verify-isolation.mjs` |
| V.6 | negative security tests | ✅ | ✅ | cross-user on every operation, tokens (`alg:none`, HS256, expired, wrong `aud`), missing service credential, CSRF Origin, throttling, log redaction |
| V.8 | recorded evidence | ✅ | ✅ | quickstart §6 checklist, isolation and perf reports |
| VI.2 | .NET nullable, analyzers as errors, clean layers | ✅ | ✅ | `Directory.Build.props`; Domain → Application → Infrastructure → Api (R1) |
| VI.1, VI.4 – VI.5 | TS strict; Conventional Commits; documented endpoints | ✅ | ✅ | unchanged tooling; OpenAPI summaries |
| VII.1 – VII.4 | health, JSON logs with correlationId and redaction, OTel, READMEs | ✅ | ✅ | R16; [compose-stack.md §2](contracts/compose-stack.md) |
| VIII.1 – VIII.3 | WCAG 2.2 AA, keyboard, tokens | ✅ | ✅ | [editor-ui.md](contracts/editor-ui.md); axe on every view |
| IX.1 | new infrastructure needs an ADR | ✅ | ✅ | PostgreSQL containers + migrators (ADR-0010). Token and session design (ADR-0011) is recorded because it sets cross-service security rules |
| IX.2 | vertical slice, one solution | ✅ | ✅ | one auth mechanism, one router, the existing parser reused in the editor |
| X.7 | runs in Compose | ✅ | ✅ | quickstart §3 – §5 |

**Result**: PASS before research and after design. No violations; Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/004-identity-projects/
├── plan.md                 # This file
├── research.md             # Phase 0 (R1 – R18)
├── data-model.md           # Phase 1
├── quickstart.md           # Phase 1
├── contracts/
│   ├── openapi/identity.v1.yaml   # draft; moves to packages/contracts/openapi/
│   ├── openapi/projects.v1.yaml   # draft; moves to packages/contracts/openapi/
│   ├── api.md               # checks per layer, headers, status codes, logs
│   ├── document-checks.md   # C# parity with the editor and engine parsers
│   ├── compose-stack.md     # services, networks, volumes, stack and isolation checks
│   └── editor-ui.md         # routes, dashboard, save states, dialogs, auth pages
├── checklists/requirements.md
└── tasks.md                # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
services/
├── dotnet/                              # build settings only, no code (R1)
│   ├── Directory.Build.props            # nullable, analyzers as errors, invariant globalization
│   ├── Directory.Packages.props         # central package versions
│   └── global.json                      # SDK 10.0.x
├── identity-service/                    # new
│   ├── IdentityService.slnx
│   ├── Dockerfile                       # sdk build → aspnet chiseled runtime
│   ├── README.md                        # env vars, migrate command, tests (VII.4)
│   ├── src/
│   │   ├── IdentityService.Domain/      # Email, Password policy, Session, throttle rules
│   │   ├── IdentityService.Application/ # SignUp, SignIn, Refresh, SignOut, Me use cases; ports
│   │   ├── IdentityService.Infrastructure/  # EF Core DbContext + migrations, PBKDF2 hasher,
│   │   │                                #   ES256 signer + JWKS writer, credential file, common passwords
│   │   └── IdentityService.Api/         # endpoints, service-credential middleware, error envelope,
│   │                                    #   health, --migrate, --probe, logging, telemetry
│   └── tests/
│       ├── IdentityService.UnitTests/
│       ├── IdentityService.IntegrationTests/   # WebApplicationFactory + Testcontainers
│       └── IdentityService.ContractTests/      # responses vs identity.v1.yaml
├── project-service/                     # new, same layout
│   ├── src/ProjectService.{Domain,Application,Infrastructure,Api}/
│   │   # Domain: Project, Revision, name rules, revision rule
│   │   # Infrastructure: DbContext + migrations, document checks (JsonSchema.Net), JWKS reader
│   └── tests/ProjectService.{UnitTests,IntegrationTests,ContractTests,ParityTests}/
├── api-gateway/                         # changed
│   └── src/                             # + routes.ts (table), userAuth.ts (jose + JWKS file),
│                                        #   upstreamProxy.ts (generalized engine proxy), origin.ts
└── schema-engine/                       # unchanged

apps/web/src/
├── app/navigation.ts                    # router (R12)
├── app/session/                         # sessionStore, authClient, broadcast sign-out
├── app/projects/                        # projectsClient, serverDocument, autosaveController,
│                                        #   conflict flow, revisions
├── app/registerProjectCommands.ts       # save (server), save to file, revision history
├── components/auth/                     # SignInPage, SignUpPage, SignInDialog
├── components/dashboard/                # Dashboard, QuickActionCard, ProjectTable, dialogs
├── components/dialogs/                  # + ConflictDialog, ConfirmRestoreDialog
├── components/shell/                    # + UserMenu, SaveStatus, ArchivedBanner
├── components/revisions/RevisionPanel.tsx
└── lib/api/                             # + identity/projects wrappers; generated/identity.ts, projects.ts
apps/web/deploy/Caddyfile                # + SPA fallback (R12)

packages/contracts/
├── openapi/identity.v1.yaml, projects.v1.yaml   # moved from specs (Foundation)
└── scripts/generate.ts                  # + two editor clients

infra/
├── postgres/Dockerfile, sf-entrypoint.sh, initdb/10-roles.sh   # R2, R3, R15
├── compose/verify-stack.mjs             # + checks of compose-stack §3
└── compose/verify-isolation.mjs         # new (compose-stack §4)

compose.yaml                             # + 6 services, 2 networks, 7 volumes; gateway env and mounts
.github/workflows/ci.yml                 # + dotnet job; container job covers 3 new images; isolation suite
.github/dependabot.yml                   # + nuget, docker digests for the new images
tools/verify.cmd                         # + dotnet steps; verify-isolation in full mode
docs/adr/0010-*.md, 0011-*.md
CODEOWNERS                               # + /services/identity-service/, /services/project-service/, /services/dotnet/, /infra/postgres/
README.md                                # architecture table ✔ marks, run instructions
```

**Structure Decision**: the README's planned layout. The two new services under `services/` use
the clean-architecture split that Constitution VI.2 requires. The gateway's engine proxy becomes a
generic upstream proxy with a route table. Editor additions follow feature 001's `src/app` and
`src/components` split.

## Phasing (input for `/speckit-tasks`)

1. **Setup**:
   - `services/dotnet` build settings and skeletons of both solutions;
   - CODEOWNERS, ADR drafts 0010 – 0011;
   - CI `dotnet` job stub, and `tools/verify.cmd` steps.
2. **Foundation** (blocks every story):
   - OpenAPI documents moved to `packages/contracts`, generated clients, drift check;
   - in both services: service-credential middleware, error envelope, health, logging, telemetry,
     `--migrate` and `--probe`;
   - database image, role scripts, Compose wiring for both databases and migrators;
   - gateway route table, upstream proxy, header rules and Origin check;
   - editor router and Caddy fallback.
3. **US1 accounts** (P1):
   - domain rules test-first: email, password, throttle;
   - PBKDF2 hasher, sessions, ES256 signer + JWKS;
   - endpoints and gateway user-token check;
   - editor session store, pages, header, broadcast sign-out.
4. **US5 isolation core** (P1, before any project endpoint ships): project-service token
   verification, `OwnerId` repository contract, 404 rule, security test scaffolding, and the
   isolation suite skeleton.
5. **US2 dashboard and projects** (P1): create, import, list, rename, duplicate, archive and
   restore endpoints; dashboard UI and dialogs.
6. **US3 save, autosave and conflicts** (P1):
   - document checks with parity;
   - the save transaction and its concurrency test;
   - editor server source, autosave controller, save status, conflict dialog, session-expiry
     resume.
7. **US4 revisions** (P2): list, document and restore endpoints; revision panel.
8. **US6 local files** (P2): Save to file command and the MVP 1 suites in both modes.
9. **Stack and polish**:
   - verify-stack and isolation checks complete; container CI job; Trivy;
   - performance run (SC-004, SC-005);
   - READMEs, `.env.example`, quickstart run, ADR acceptance.

## Risks

| Risk | Mitigation |
|---|---|
| `Secure` cookie refused on `http://127.0.0.1` | quickstart and e2e use `localhost`; first container e2e checks both; README note (R5) |
| Compose `volume.subpath` unsupported on an older Docker | quickstart requires Compose ≥ 2.23; `verify-stack` prints the version; fallback is one volume per role (2 more volumes per database) |
| PostgreSQL image under a read-only root filesystem, running as uid 70 | verified first in Foundation with the role scripts; tmpfs for `/var/run/postgresql`; data in volumes only |
| `JsonSchema.Net` or `System.Text.Json` edge cases differ from Ajv | normalization table in [document-checks.md](contracts/document-checks.md); every new case becomes a shared fixture run by all three parsers |
| Trivy HIGH findings in the base images | chiseled .NET runtime; `gosu` removed from the database image; Dependabot digest updates |
| Testcontainers needs Docker in local and CI test runs | the CI runner has Docker; locally `verify.cmd` runs after Docker Desktop starts; the unit tests don't need Docker |
| Timing difference between unknown and known emails | dummy-hash verification; a median-duration test with tolerance (R6) |
| Lost edits on session expiry or network loss | edits stay in memory; the save resumes after sign-in or reconnect; the `beforeunload` guard; SC-003 journeys |

## Complexity Tracking

No Constitution violations to justify.
