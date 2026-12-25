---
description: "Task list for feature 004: user accounts and server-saved projects (MVP 2)"
---

# Tasks: User Accounts and Server-Saved Projects (MVP 2)

**Input**: Design documents from `specs/004-identity-projects/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Required. They come from these Constitution items:

- V.1: domain rules are written test-first (password, email, throttle, revision and name rules).
- V.4: contract tests for both APIs.
- V.5: an e2e test for every journey.
- V.6: negative security tests (cross-user access, token forgery, missing service credential,
  throttling, log redaction).

In every phase, write the test tasks first and see them fail before the implementation tasks.

**Organization**: tasks are grouped by user story. Spec priorities:

- P1: US1, US2, US3, US5
- P2: US4, US6

The US5 core (owner checks) comes **before** any project endpoint, so no project endpoint ever
exists without authorization.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: The user story the task serves (US1 – US6). Setup, Foundational and Polish tasks
  have no story label.
- **(IDs)**: tasks without a story label cite the requirement and success-criterion IDs they
  satisfy, plus Constitution items where they apply (Constitution I.2). Story tasks are traced
  through their story and the requirement IDs in their text.

## Path conventions

- `IS` = `services/identity-service`:
  - `src/IdentityService.{Domain,Application,Infrastructure,Api}/`
  - `tests/IdentityService.{UnitTests,IntegrationTests,ContractTests}/`
- `PS` = `services/project-service`:
  - `src/ProjectService.{Domain,Application,Infrastructure,Api}/`
  - `tests/ProjectService.{UnitTests,IntegrationTests,ContractTests,ParityTests}/`
- Gateway: `services/api-gateway/` (`src/`, `tests/`)
- Editor: `apps/web/`:
  - `src/app/`, `src/components/`, `src/lib/api/`
  - tests in `tests/unit`, `tests/component`, `tests/e2e`, `tests/perf`
- Contracts: `packages/contracts/`. Fixture root: `FX = packages/contracts/fixtures/canonical-schema/v1`
- Integration tests use Testcontainers with the stack's own database image, built from
  `infra/postgres/Dockerfile`, so roles and grants are the real ones.

---

## Phase 1: Setup (shared infrastructure)

**Purpose**: Skeletons, build settings, ownership, CI and verify wiring, decision records.

- [X] T001 (FR-043; II.1) Add `/services/identity-service/`, `/services/project-service/`, `/services/dotnet/` and `/infra/postgres/` lines (owner `@omdhamane`) to the root `CODEOWNERS`
- [X] T002 [P] (FR-043; VI.2) Create `services/dotnet/Directory.Build.props`, which every project under `services/identity-service` and `services/project-service` imports through a one-line `Directory.Build.props` in each service:
  - nullable enabled, `TreatWarningsAsErrors`, `AnalysisLevel latest-recommended`, `InvariantGlobalization`;
  - `RestorePackagesWithLockFile`, `ManagePackageVersionsCentrally`.

  Also create `services/dotnet/Directory.Packages.props` with the versions of research R1/R14 and plan Technical Context, and `services/dotnet/global.json` (SDK `10.0.403`, `rollForward: latestFeature`).
- [X] T003 [P] (FR-043; VI.2) Create the identity-service skeleton:
  - `IS/IdentityService.slnx` with the 4 source and 3 test projects (xUnit v3, coverlet);
  - project references pointing inward only (Domain ← Application ← Infrastructure ← Api);
  - an architecture test `IS/tests/IdentityService.UnitTests/ArchitectureTests.cs` that fails if a project references an outer layer;
  - `packages.lock.json` from `dotnet restore`.
- [X] T004 [P] (FR-043; VI.2) Create the project-service skeleton the same way (`PS/ProjectService.slnx`, 4 source and 4 test projects including `ParityTests`, architecture test, lock files)
- [X] T005 [P] (FR-052; VII.4) Add README skeletons `IS/README.md` and `PS/README.md`: purpose, run, migrate, test, and an environment table to be completed from [contracts/compose-stack.md §2](contracts/compose-stack.md) (Constitution VII.4)
- [X] T006 (FR-052; V.2, V.7, IV.8) Add a `dotnet` job to `.github/workflows/ci.yml`. For each service it runs:
  - `dotnet format --verify-no-changes`;
  - `dotnet build -c Release`, with analyzers as errors;
  - `dotnet test`, with Testcontainers on the runner's Docker and the coverlet line threshold 80 on the `*.Domain` and `*.Application` assemblies (V.2).

  Add both services' `packages.lock.json` to the OSV scan, and add `nuget` entries for both services to `.github/dependabot.yml`.
- [X] T007 (FR-050, SC-002) Add steps `dotnet-format`, `dotnet-build` and `dotnet-test` for both services to `tools/verify.cmd`. Add `verify-isolation` (`node infra/compose/verify-isolation.mjs`) after `verify-stack` in `full` mode.
  - In `full` mode, set the test limits of research R7 before `compose-up` **in the process environment only, never in `.env`**: `SF_SIGN_UP_LIMIT_PER_HOUR=1000`, `SF_SIGN_IN_CLIENT_FAILURE_LIMIT=1000` and `SF_AUTH_RATE_LIMIT_PER_MINUTE=1000`. Compose prefers shell variables over a user's `.env`. Without them, repeated e2e and isolation runs from one machine would hit the default limits (analysis H1).
  - Then add a `compose-defaults` step that restarts identity-service without these variables and runs `node infra/compose/verify-stack.mjs --limits`. The `--limits` check confirms the running service reports the defaults 5 and 20 on its readiness detail.
- [X] T008 [P] (FR-043, FR-051; IX.1) Draft `docs/adr/0010-postgresql-databases-for-domain-services.md` (Status: Proposed) from research R2, R3 and R15: one container per service, own network, owner and app roles, migrator jobs, generated credentials, append-only grants
- [X] T009 [P] (FR-005, FR-042; I.4) Draft `docs/adr/0011-user-tokens-and-sessions.md` (Status: Proposed) from research R4, R5 and R9:
  - ES256 per-start key and JWKS file;
  - 15-minute access token in memory;
  - HttpOnly `SameSite=Strict` renewal cookie without rotation, and why;
  - gateway plus service verification;
  - per-callee service credentials.

**Checkpoint**: both solutions build and their empty test suites run. `pnpm install`, the CI job and
`tools\verify.cmd` include the .NET steps.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: Contracts and generated clients, the service frame (credential, errors, health, logs,
telemetry, migrate and probe modes), databases in Compose, the gateway's route table and upstream
proxy, and the editor router. Every story depends on this phase.

**⚠️ CRITICAL**: No user story work starts before this phase is complete.

### Contracts and generated clients

- [X] T010 (FR-044) Move the drafts [contracts/openapi/identity.v1.yaml](../../packages/contracts/openapi/identity.v1.yaml) and [contracts/openapi/projects.v1.yaml](../../packages/contracts/openapi/projects.v1.yaml) to `packages/contracts/openapi/`. Extend `packages/contracts/tests/openapi.contract.test.ts` so it parses all three documents as valid OpenAPI 3.1 and resolves every `$ref` (including `../canonical-schema/v1/canonical-schema.v1.json`).
- [X] T011 (FR-044) Extend `packages/contracts/scripts/generate.ts` to generate `apps/web/src/lib/api/generated/identity.ts` and `projects.ts` with `openapi-typescript`. `pnpm contracts:check` must fail when they differ from a fresh generation (III.4).
- [X] T012 [P] (FR-005, FR-041) Write failing tests `apps/web/tests/unit/api/authedClient.test.ts` for a wrapper factory `createAuthedClient({ getToken, renew })`. It:
  - adds `Authorization: Bearer` and `X-Request-ID`;
  - on a 401 `TOKEN_EXPIRED` or `NOT_SIGNED_IN`, calls `renew()` once and retries once;
  - returns a 401 `SESSION_EXPIRED` from renew unchanged;
  - never reads or writes `localStorage` or `sessionStorage` (spied).
  **As built**: the test is `apps/web/tests/unit/lib/authedClient.test.ts`, next to the existing client test.
- [X] T013 (FR-005, FR-044) Implement `apps/web/src/lib/api/authedClient.ts`, plus `identityClient.ts` and `projectsClient.ts`, which are typed with the generated paths and contain no hand-written request types. They must pass T012.

### Service frame (both services, test-first)

- [X] T014 [P] (FR-042, FR-052) Write failing tests in `IS/tests/IdentityService.IntegrationTests/FrameTests.cs` for:
  - **Service credential**: every non-`/health/*` request without `X-SF-Service-Token`, or with a wrong one, gets 401 `SERVICE_UNAUTHORIZED` before any other handling. The comparison is constant-time (`CryptographicOperations.FixedTimeEquals`). At start, a fresh 256-bit token is written to `SF_SERVICE_TOKEN_FILE` with mode 0400.
  - **Error envelope** `{code, message, correlationId}`: unknown path 404 `NOT_FOUND`, 415, 413 above 10 MB, and 500 `INTERNAL_ERROR` without exception details.
  - **`X-Request-ID`**: kept when it matches `^[A-Za-z0-9._-]{1,64}$`, otherwise generated, and echoed.
  - **Logs**: one JSON log line per request with `correlationId` and the path without its query.
  - **Health**: `/health/live` gives 200; `/health/ready` gives 503 while the database is unreachable.
- [X] T015 (FR-042, FR-052) Implement the identity-service frame in `IS/src/IdentityService.Api/` to pass T014:
  - `Program.cs` and `ServiceCredential.cs` (middleware and file writer);
  - `ErrorEnvelope.cs`, `Correlation.cs`, `Health.cs`;
  - JSON console logging and OpenTelemetry setup (R16).
- [X] T016 [P] (FR-042, FR-052) Write the same failing frame tests for project-service in `PS/tests/ProjectService.IntegrationTests/FrameTests.cs`
- [X] T017 (FR-042, FR-052) Implement the project-service frame in `PS/src/ProjectService.Api/` to pass T016. This is its own copy: no shared library (II.3).
- [X] T018 [P] (FR-050, FR-052) Add the modes `--migrate` (applies EF migrations with the owner credential, then exits 0, or 1 on failure) and `--probe ready|live` (GET `127.0.0.1:<port>/health/<x>`, exit 0 on 200, otherwise 1, timeout 2 s) to both `Program.cs` files. Test them in `*.IntegrationTests/ModesTests.cs` (probe against a running and a stopped host).

### Databases

- [X] T019 (FR-043, FR-051) Create `infra/postgres/`:
  - `Dockerfile`: `postgres:17-alpine` by digest, with `gosu` removed and `USER 70:70`;
  - `sf-entrypoint.sh`: per research R3, generates `owner/password`, `app/password` and the superuser password with mode 0400 on a fresh `/run/sf-db` volume, then runs `docker-entrypoint.sh`;
  - `initdb/10-roles.sh`: creates `${SF_DB_PREFIX}_owner` (owns the database) and `${SF_DB_PREFIX}_app` (login only), and revokes `PUBLIC` rights on the database and the schema `public`.

  Add a Testcontainers fixture to each service's `IntegrationTests` (`PostgresFixture.cs`) that builds this image and connects as the app role after the service's migrations have run.
- [X] T020 [P] (FR-001, FR-043) Write the failing identity migration test `IS/tests/IdentityService.IntegrationTests/MigrationTests.cs`:
  - the migration applies on an empty database and creates exactly the tables and indexes of [data-model.md §1](data-model.md);
  - the app role has the rights of the §1 role table and no others: `CREATE TABLE`, `DROP` and `ALTER` fail, and so does `DELETE FROM users`.
- [X] T021 [P] (FR-043, SC-009) Write the failing project migration test `PS/tests/ProjectService.IntegrationTests/MigrationTests.cs`: tables and indexes of [data-model.md §2](data-model.md); as the app role, `UPDATE revisions`, `DELETE FROM revisions` and `CREATE TABLE` fail with `permission denied` (SC-009).
- [X] T022 (FR-043) Implement `IS/src/IdentityService.Infrastructure/Persistence/IdentityDbContext.cs` and the initial migration, with the grants to the app role in the migration, to pass T020
- [X] T023 (FR-043, SC-009) Implement `PS/src/ProjectService.Infrastructure/Persistence/ProjectsDbContext.cs` and the initial migration, with grants (none for `UPDATE`/`DELETE` on `revisions`), to pass T021
- [X] T024 (FR-050 – FR-052) Extend `infra/compose/verify-stack.mjs` with the failing checks 1, 2, 3, 6 and 7 of [contracts/compose-stack.md §3](contracts/compose-stack.md): users and hardening of the new containers, migrators exited with 0, ports, reachability between networks, credential file modes, and no secrets in `git ls-files`. Also print `docker compose version` and fail below 2.23 (plan risk).
- [X] T025 (FR-043, FR-050 – FR-052) Extend `compose.yaml` per [contracts/compose-stack.md §1 – §2](contracts/compose-stack.md) until T024 passes:
  - 6 services: `identity-db`, `identity-migrate`, `identity-service`, `project-db`, `project-migrate`, `project-service`;
  - networks `identity-data` and `project-data`;
  - 7 volumes, with `volume.subpath` mounts;
  - `depends_on` chains, including project-service on identity-service healthy (compose-stack §1, start order);
  - gateway environment and read-only mounts;
  - the `x-hardening` anchor, with `user: "70:70"` and a tmpfs `/var/run/postgresql` for the databases;
  - updated network-layout comments, including the fifth rule.

  Add `IS/Dockerfile` and `PS/Dockerfile` (sdk:10.0 build → aspnet:10.0-noble-chiseled, both by digest; `--probe ready` as the Compose health check).

### Gateway: route table and upstream proxy (research R8, [contracts/api.md](contracts/api.md))

- [X] T026 [P] (FR-041, FR-042, FR-050) Write failing tests `services/api-gateway/tests/routes.test.ts`, with stub upstreams for engine, identity and projects:
  - **Route table**: unknown paths give 404 `NOT_FOUND`, and nothing is forwarded.
  - **Engine**: existing engine behaviour is unchanged (the existing `proxy.test.ts` and `limits.test.ts` stay green).
  - **Headers**: `X-SF-Service-Token` and `X-SF-Client-Address` sent by the client are removed. Each upstream gets its own credential. `X-SF-Client-Address` goes to identity only. `Cookie` is forwarded to `/api/v1/auth/*` only. `Set-Cookie` is passed back from identity only.
  - **Origin**: an `Origin` that differs from the request's own origin gives 403 `ORIGIN_REFUSED` on `/api/v1/auth/*` and `/api/v1/projects/*`.
  - **Rate limits**: per-route limits from the env (`SF_AUTH_RATE_LIMIT_PER_MINUTE`, `SF_PROJECT_RATE_LIMIT_PER_MINUTE`).
  - **Upstream failures**: a timeout gives 504 `UPSTREAM_TIMEOUT`; an unreachable upstream gives 503 `SERVICE_UNAVAILABLE`; an upstream 401 `SERVICE_UNAUTHORIZED` makes the gateway re-read the file and retry once.
  - **Logs**: log lines carry `upstream`.
- [X] T027 (FR-041, FR-042, FR-050) Implement `services/api-gateway/src/routes.ts`, `upstreamProxy.ts` (generalized from `engineProxy.ts`), `origin.ts` and the `server.ts` and `index.ts` configuration changes to pass T026, and update `tests/contract.test.ts` for the new routes
- [X] T028 [P] (FR-041, FR-042) Write failing tests `services/api-gateway/tests/userAuth.test.ts` with a test ES256 key and JWKS file:
  - `/api/v1/auth/me` and `/api/v1/projects/**` without a token, or with a malformed one, give 401 `NOT_SIGNED_IN`;
  - an expired token gives `TOKEN_EXPIRED`;
  - `alg: none`, HS256, a wrong `iss` or `aud`, and an unknown `kid` are refused;
  - an unknown `kid` makes the gateway reload the JWKS file at most every 5 s;
  - a missing or unreadable JWKS file: the gateway still starts, every protected request gets 401 `NOT_SIGNED_IN` and isn't forwarded, the engine routes keep working, and tokens are accepted once the file appears (research R4);
  - the stub upstream receives no request when the token is refused;
  - a valid token is forwarded with `Authorization` unchanged.
- [X] T029 (FR-041, FR-042) Add `jose` to `services/api-gateway/package.json` and implement `services/api-gateway/src/userAuth.ts` to pass T028

### Editor: router and deep links

- [X] T030 [P] (FR-007) Write failing tests `apps/web/tests/unit/app/navigation.test.ts` for the route table in [contracts/editor-ui.md §1](contracts/editor-ui.md): matching, `document.title`, `pushState`/`popstate`, and `next` accepted only for same-origin `/projects/…` paths (`//evil`, `https:` and `/sign-in` are refused)
- [X] T031 (FR-007, FR-053) Implement `apps/web/src/app/navigation.ts` and a route switch in `apps/web/src/App.tsx`, to pass T030. Signed out, `/` and `/editor` render the MVP 1 editor unchanged, and the existing e2e suite stays green.
- [X] T032 (FR-007) Add the single-page-app fallback to `apps/web/deploy/Caddyfile` (`try_files {path} /index.html` outside `/api/*`, `/assets/*` and `/health/*`). Extend `apps/web/tests/e2e/security-headers.spec.ts`: `/projects/x` returns the index page with the full security headers and an unchanged CSP, and a missing `/assets/x.js` gives 404. This spec runs in both the preview `e2e` run (`playwright.config.ts`, against `vite preview`, which already falls back) and `e2e:container` (`playwright.container.config.ts`, against Caddy). The Caddy fallback is proven only by the container run, so T032 counts as done only once that run passes (analysis L4).

- [X] T032a (FR-005, FR-053, SC-008) Separate the e2e suites (analysis H2, H3):
  - **Tagging**: follow the existing tag convention. The preview config already sets `grepInvert: /@services/`, and the container config sets `grepInvert: /@preview-only/`.
    - Every `mvp2-*.spec.ts` test is tagged `@stack`.
    - `apps/web/playwright.config.ts` changes to `grepInvert: /@services|@stack/`, so the preview `e2e` run (no services) never runs stack journeys.
    - `playwright.services.config.ts` (engine and gateway only, no identity or projects) also excludes `@stack`.
  - **Container config**: `apps/web/playwright.container.config.ts` keeps running everything not tagged `@preview-only`, so it includes the `@stack` tests. Its default `SF_BASE_URL` changes to `http://localhost:<port>` instead of `http://127.0.0.1:<port>`, so the `Secure` session cookie works (research R5).
  - **127.0.0.1**: the 127.0.0.1 behaviour is checked once, explicitly, in T040.
  - **Proof**: run `pnpm --filter web e2e` and `e2e:container` with a placeholder `mvp2-smoke.spec.ts` (deleted in T040). With `--list`, the preview and services runs must list 0 `@stack` tests, and the container run must list the placeholder.

**Checkpoint**:

- `docker compose up --build -d --wait` starts the whole stack: both services healthy and both migrators exited with 0.
- `verify-stack` passes the checks added so far.
- The gateway routes to the real services, which answer 404 for endpoints that aren't built yet.
- The editor works as before.

---

## Phase 3: User Story 1 — Create an account and sign in (Priority: P1) 🎯 MVP

**Goal**: sign up, sign in, sign out and throttling, with generic messages (FR-001 – FR-007,
FR-045).

**Independent Test**: spec US1. Sign up, sign out, sign in. Five wrong passwords lock the email,
and the messages never reveal whether an email exists.

### Tests for User Story 1 (write first, see them fail)

- [X] T033 [P] [US1] Write unit tests `IS/tests/IdentityService.UnitTests/Domain/`:
  - **`EmailTests`**: trimming, invariant lowercasing, the validity rules of [data-model.md §1](data-model.md), 254-character limit.
  - **`PasswordPolicyTests`**: 11/12/128/129 code points counted after NFC, astral characters count as one, a common password is refused in any letter case.
  - **`ThrottlePolicyTests`**:
    - 4 failures within 15 min are allowed;
    - the 5th failure locks the email until the 5th failure + 15 min;
    - failures older than 15 min don't count;
    - 20 per client;
    - 5 sign-ups per client per hour;
    - `Retry-After` rounds up to whole seconds.
- [X] T034 [P] [US1] Write unit tests `IS/tests/IdentityService.UnitTests/Infrastructure/`:
  - **`Pbkdf2PasswordHasherTests`**: the `pbkdf2-sha512$210000$…` format, verify true/false, a malformed stored hash returns false without throwing, the parameters are read from the stored string.
  - **`CommonPasswordListTests`**: 100,000 entries are loaded, and the `SOURCE.md` and `LICENSE` files sit next to the list.
  - **`Es256TokenIssuerTests`**: header `alg ES256` and `kid`; claims `iss`, `aud`, `sub`, `sid`, `jti`, `iat`; `exp` = `iat` + 900 s; no email claim.
  - **`JwksFileWriterTests`**: atomic replace, mode 0444, only public parameters (no `d`).
- [X] T035 [P] [US1] Write integration tests `IS/tests/IdentityService.IntegrationTests/AuthEndpointsTests.cs` for every row of [contracts/api.md §3](contracts/api.md):
  - **Sign-up**: 201, with the `sf_session` cookie attributes `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api/v1/auth` and `Max-Age=604800`. A duplicate email in a different case or with spaces gives 409 `EMAIL_UNAVAILABLE`. Sign-up errors come in the validation order of api.md.
  - **Sign-in**: wrong password and unknown email give byte-identical bodies apart from `correlationId`. After 5 failures, sign-in gives 429 `SIGN_IN_LOCKED` with `Retry-After`, even with the right password. An unknown email locks the same way. The client limit is 20, and the sign-up limit is 5 per hour.
  - **Configurable client limits** (research R7): with `SF_SIGN_UP_LIMIT_PER_HOUR` and `SF_SIGN_IN_CLIENT_FAILURE_LIMIT` unset, the defaults 5 and 20 apply. Set values are honoured. Zero, negative or non-numeric values make the service fail at start. The per-email lock (5 failures, 15 min) is not configurable.
  - **Readiness reports the limits** (analysis M6): `/health/ready` answers `{"status":"ready","limits":{"signUpPerHour":<n>,"signInClientFailures":<n>}}` with the effective values, both for the defaults and for configured values. The response contains nothing else from the configuration, and the body matches the shape in [contracts/compose-stack.md §2](contracts/compose-stack.md).
  - **Refresh**: slides `expires_at`. A missing, revoked or expired session gives 401 `SESSION_EXPIRED`.
  - **Sign-out**: 204, also without a cookie, and clears the cookie. A refresh afterwards gives 401.
  - **`/me`**: needs a valid bearer token.
  - **Client address**: `X-SF-Client-Address` is used only with a valid service credential.
- [X] T036 [P] [US1] Write security tests `IS/tests/IdentityService.IntegrationTests/SecurityTests.cs`:
  - **Timing parity**: median sign-in durations for an unknown and a known email with a wrong password, 50 runs each, differ by less than 20 % (R6).
  - **Log redaction**: a known email, password, access token and cookie value, sent through every endpoint, never appear in the captured logs.
  - **Security events**: the events of api.md §6 are logged with their fields.
  - **Token forgery on `/me`**: `alg: none`, HS256 signed with the public key, an expired token and a wrong `aud` are all refused.
- [X] T037 [P] [US1] Write contract tests `IS/tests/IdentityService.ContractTests/IdentityContractTests.cs`. They load `packages/contracts/openapi/identity.v1.yaml` and validate the status code, headers and body schema of every response produced by the T035 scenarios against the operation (V.4).
- [X] T038 [P] [US1] Write editor unit tests `apps/web/tests/unit/app/session/sessionStore.test.ts`:
  - one `refresh` at start;
  - renewal 60 s before `expiresAt` only if there was user input (`keydown`, `pointerdown`, `touchstart`) in the last 15 min, with one renewal in flight at a time;
  - with no input for 15 min, no renewal request is sent at all over 8 simulated days (fake timers); the next user-caused request gets 401 `TOKEN_EXPIRED`, renews once and retries (FR-005, analysis H4);
  - the input listeners record only a timestamp (no key or position data);
  - `SESSION_EXPIRED` leads to `signedOut` while `editorStore` keeps its model and dirty flag;
  - a `BroadcastChannel("sf-session")` `signed-out` message from another tab clears the token at once;
  - sign-out posts that message;
  - no access to `localStorage` or `sessionStorage`.
  **As built**: the session store is `apps/web/src/app/session/sessionStore.ts` (the session client and broadcast live in it; there are no separate `authClient.ts`/`broadcast.ts` files).
- [X] T039 [P] [US1] Write component tests `apps/web/tests/component/auth/SignInPage.test.tsx` and `SignUpPage.test.tsx`:
  - labels and `autocomplete` values;
  - password show/hide;
  - rule text linked with `aria-describedby`;
  - error summary focused, with the field errors and the messages of api.md §3;
  - the 429 countdown from `Retry-After`;
  - submit disabled while in flight, Enter submits;
  - no `action` attribute;
  - the links between the two pages.

  Write header tests `apps/web/tests/component/shell/UserMenu.test.tsx`: the email and "Sign out" when signed in, "Sign in" and "Sign up" when signed out (FR-006).
- [X] T040 [US1] Write the e2e test `apps/web/tests/e2e/mvp2-us1-accounts.spec.ts`, run by `playwright.container.config.ts` in Chromium and Firefox, for the US1 acceptance scenarios 1 – 5:
  - sign up and land on `/`, measuring the time from opening `/sign-up` to the dashboard heading being visible, with the form filled by the test. It must be under 60 s, and the measured time is written to the test output (SC-001, analysis L1). The manual check in T097 remains for a human-paced run;
  - sign out, sign in;
  - 5 wrong passwords, then the lock message;
  - an unknown email gives the same messages;
  - an existing email gives the sign-up message;
  - two tabs: signing out in one signs out the other;
  - axe on both pages.

  Delete the T032a placeholder `mvp2-smoke.spec.ts`. The suite runs on the `localhost` base URL (T032a). One extra test opens the app on `http://127.0.0.1:<port>`, signs in and reloads, and records whether the session survives (research R5). If it doesn't, the test asserts the documented behaviour instead of failing, and T096 adds the README note.
  **As built**: `playwright.container.config.ts` runs Chromium only (existing convention since feature 002; Firefox runs in the preview suite). Recorded on 2026-11-10: sign-up took 0.8 s, and the `Secure` session cookie also survives a reload on `127.0.0.1` in Chromium.

### Implementation for User Story 1

- [X] T041 [US1] Implement `IS/src/IdentityService.Domain/` (`Email`, `PasswordPolicy`, `ThrottlePolicy`, `Session`, `UserId`) to pass T033
- [X] T042 [US1] Implement `IS/src/IdentityService.Infrastructure/`:
  - `Security/Pbkdf2PasswordHasher.cs`;
  - `Security/CommonPasswords/` (`common-passwords.txt` from SecLists `Pwdb_top-100000.txt`, with `SOURCE.md` and `LICENSE`, loaded into a `FrozenSet`);
  - `Tokens/Es256TokenIssuer.cs` (per-start key, random `kid`);
  - `Tokens/JwksFileWriter.cs`.

  These must pass T034.
  **As built**: no NFC normalization (research R6, as built): the runtime has invariant globalization and no ICU.
- [X] T043 [US1] Implement `IS/src/IdentityService.Application/`:
  - use cases `SignUp`, `SignIn` (dummy-hash verification for unknown emails), `Refresh`, `SignOut`, `GetCurrentUser`;
  - ports `IUserRepository`, `ISessionRepository`, `IThrottleStore`, `IPasswordHasher`, `ITokenIssuer`, `IClock`.
- [X] T044 [US1] Implement EF repositories and `ThrottleSweep` (a hosted service that deletes rows older than 1 h) in `IS/src/IdentityService.Infrastructure/Persistence/`
- [X] T045 [US1] Implement the endpoints in `IS/src/IdentityService.Api/Endpoints/AuthEndpoints.cs`: cookie handling, error mapping to api.md §3, and the security events (FR-045). They must pass T035 – T037.
- [X] T046 [US1] Implement `apps/web/src/app/session/` (`sessionStore.ts`, `authClient.ts`, `broadcast.ts`) to pass T038, and wire `renew` and `getToken` into `createAuthedClient`
- [X] T047 [US1] Implement `apps/web/src/components/auth/SignInPage.tsx` and `SignUpPage.tsx`, and `apps/web/src/components/shell/UserMenu.tsx` with the header changes, using design tokens only. Wire the routes `/sign-in`, `/sign-up` and the signed-in `/` placeholder until US2. They must pass T039 and T040.
  **As built**: the signed-in `/` shows a placeholder projects page (`components/pages/ProjectsHome.tsx`) until US2; a signed-in project link shows "Project not found" until US2.

**Checkpoint**: US1 passes in `e2e:container`. Accounts and sessions work end to end through the
gateway.

---

## Phase 4: User Story 5 — Nobody can reach another user's projects (Priority: P1), core

**Goal**: project-service authorizes every request before any project endpoint exists (FR-040 –
FR-042, IV.1, IV.2).

**Independent Test**: spec US5, finished in Phase 9 once every operation exists.

### Tests for User Story 5 (core)

- [X] T048 [P] [US5] Write failing tests `PS/tests/ProjectService.IntegrationTests/UserTokenTests.cs`:
  - a missing service credential gives 401 `SERVICE_UNAUTHORIZED`, and this check comes first;
  - with the credential, a missing token, `alg: none`, HS256, a wrong `iss` or `aud`, or an unknown `kid` gives 401 `NOT_SIGNED_IN`;
  - an expired token gives `TOKEN_EXPIRED`;
  - an unknown `kid` reloads the JWKS file at most every 5 s;
  - a missing or unreadable JWKS file: the service starts, `/health/ready` still depends only on the database, every token is refused with 401 `NOT_SIGNED_IN` (never accepted), `jwks_unavailable` is logged once per retry window, and once the file is written a valid token is accepted within 5 s (research R4);
  - a valid ES256 token from a test key in a temporary JWKS file is accepted.
- [X] T049 [P] [US5] Write failing unit tests `PS/tests/ProjectService.UnitTests/Authorization/`:
  - **`OwnerIdTests`**: built only from a verified `sub` claim.
  - **`RepositoryContractTests`**: reflection checks that every public method of `IProjectRepository` takes an `OwnerId`.
  - **`ProjectAccessTests`**: a project owned by someone else and an unknown ID both map to the same `NotFound` result, and the refusal is logged as `project_access_refused`.

### Implementation for User Story 5 (core)

- [X] T050 [US5] Implement `PS/src/ProjectService.Infrastructure/Tokens/JwksFileKeyResolver.cs` and the JwtBearer configuration in `PS/src/ProjectService.Api/` (ES256 only, 30 s skew, error mapping) to pass T048
  **As built**: `JsonWebTokenHandler` in `Api/Hosting/UserAuthentication.cs` instead of the JwtBearer handler (research R4, as built).
- [X] T051 [US5] Implement `OwnerId` (Domain), `IProjectRepository` and `ProjectAccess` (Application), and the `project_access_refused` event to pass T049
- [X] T052 [US5] Write `infra/compose/verify-isolation.mjs` per [contracts/compose-stack.md §4](contracts/compose-stack.md), with the full operation table. Operations that don't exist yet are reported as `PENDING`, not as passes, so the suite fails until Phase 9.
  **As built**: run on 2026-11-10 against the stack: sign-up of A and B and the no-token check pass; all eight operations are PENDING (no project endpoints yet), so the suite exits 1 by design.

**Checkpoint**: project-service refuses every unauthenticated or forged request. No project endpoint
exists yet.

---

## Phase 5: User Story 2 — Create and open server-saved projects from a dashboard (Priority: P1)

**Goal**: the dashboard and project management, and opening a project in the editor (FR-010 –
FR-017, FR-020).

**Independent Test**: spec US2. Create, rename, duplicate, archive and search, then open.

### Tests for User Story 2 (write first, see them fail)

- [X] T053 [P] [US2] Write unit tests `PS/tests/ProjectService.UnitTests/Domain/ProjectNameTests.cs` and `ProjectTests.cs`:
  - trimming, 1 and 100 code points accepted, 0 and 101 refused, control characters refused;
  - copy name "<name> (copy)", with the 93-code-point cut of [data-model.md §3](data-model.md);
  - archive and restore transitions;
  - rename doesn't change `latest_revision`.
- [X] T054 [P] [US2] Write parity tests `PS/tests/ProjectService.ParityTests/DocumentFixturesTests.cs`. They read `FX/` and `FX/document-reasons.json` directly:
  - `valid/*`, `semantic/*`, `reader/*` and `perf/*` are accepted;
  - `invalid-structure/*` and `refused/*` are refused at the stage named for each file.

  Write unit tests `PS/tests/ProjectService.UnitTests/Documents/DocumentCheckerTests.cs` for each stage and each normalization row of [contracts/document-checks.md](contracts/document-checks.md):
  - one BOM removed, invalid UTF-8;
  - `NaN`, escaped lone surrogates;
  - root array, missing `formatVersion`;
  - `formatVersion` `true`, `2`, `"1"` and `1.0`;
  - duplicate keys, last wins;
  - dangerous keys dropped at every depth;
  - `1e400`, trailing `\n` in an ID;
  - depth above 256;
  - every schema pattern has the `^…$` shape.
- [X] T055 [P] [US2] Write integration tests `PS/tests/ProjectService.IntegrationTests/ProjectEndpointsTests.cs`:
  - **Create**: kind `create` and kind `import` give revision 1 with the matching kind. A refused document gives 422 `DOCUMENT_REFUSED` with `reason` and `path`, and nothing is stored. Above 10 MB gives 413.
  - **List**: active and archived lists, sorted by `updated_at` descending, containing only the caller's projects.
  - **Get**: returns the project.
  - **Rename**: no new revision, `updated_at` changes. `NAME_INVALID` for an invalid name.
  - **Archive / restore to list**: both work, and neither changes `updated_at` (data-model §2).
  - **Duplicate**: the copy holds the latest document as revision 1 with kind `duplicate`. Duplicating an archived project is allowed and the copy is active.
  - **Revision document**: `getRevisionDocument` returns the stored bytes exactly, compared against every `FX/valid` file.
  - **Other owners**: for each operation, another owner's project and a random or malformed ID give identical 404 `PROJECT_NOT_FOUND`.
  - **Check order**: another owner's project combined with a refused document still gives 404.
- [X] T056 [P] [US2] Write contract tests `PS/tests/ProjectService.ContractTests/ProjectsContractTests.cs` for the T055 operations against `projects.v1.yaml`
- [X] T057 [P] [US2] Write editor unit tests `apps/web/tests/unit/app/projects/projectsStore.test.ts`:
  - load, view switch, case-insensitive filter, sorting;
  - loading, empty, empty-search and error with retry states;
  - rename, archive, restore and duplicate update the list.
- [X] T058 [P] [US2] Write component tests `apps/web/tests/component/dashboard/Dashboard.test.tsx` per [contracts/editor-ui.md §3](contracts/editor-ui.md):
  - the three quick-action cards;
  - the search label and the polite result count;
  - the tabs;
  - table columns and the `datetime` attribute;
  - row actions per state;
  - New, Rename and Archive dialogs with validation;
  - the duplicate toast with "Open";
  - every state text;
  - keyboard-only operation.
- [X] T059 [P] [US2] Write unit tests `apps/web/tests/unit/app/projects/openProject.test.ts`:
  - opening `/projects/<id>` fetches the project and its latest revision document, parses it with `parse.ts`, and sets `source` to `{kind: "server", projectId, name, baseRevision, archived}`;
  - a 404 shows the "Project not found" view;
  - "Import file" runs the MVP 1 file checks before creating, and a refused file creates nothing.
- [X] T060 [US2] Write the e2e test `apps/web/tests/e2e/mvp2-us2-dashboard.spec.ts` for US2 acceptance scenarios 1 – 7, with axe on the dashboard in its empty, list, archived and dialog states

### Implementation for User Story 2

- [X] T061 [US2] Implement `PS/src/ProjectService.Domain/` (`Project`, `ProjectName`, `RevisionKind`) to pass T053
- [X] T062 [US2] Implement `PS/src/ProjectService.Infrastructure/Documents/DocumentChecker.cs` (stages and normalization of document-checks.md; the schema is bundled at build time from `packages/contracts/canonical-schema/v1/` with trailing-`$` pattern rewriting) to pass T054. Add any new edge case as a shared fixture, check it with the editor's `document-fixtures.test.ts` and the engine's parity suite first, and record it in research R11.
- [X] T063 [US2] Implement the use cases `CreateProject`, `ListProjects`, `GetProject`, `UpdateProject`, `DuplicateProject` and `GetRevisionDocument`, the EF repository (every query filtered by `OwnerId`), and the endpoints in `PS/src/ProjectService.Api/Endpoints/ProjectEndpoints.cs`, to pass T055 – T056
- [X] T064 [US2] Implement `apps/web/src/app/projects/projectsStore.ts` and `openProject.ts`, plus the `source` field in `apps/web/src/app/store.tsx`/`ui.tsx`, to pass T057 and T059
- [X] T065 [US2] Implement `apps/web/src/components/dashboard/` (`Dashboard.tsx`, `QuickActionCard.tsx`, `ProjectTable.tsx`, `NewProjectDialog.tsx`, `RenameProjectDialog.tsx`, `ArchiveProjectDialog.tsx`) and the "Project not found" view, using design tokens only (`brand.navy` header, `brand.gold` accents), to pass T058 and T060

**As built (Phase 5)**: the domain tests are `Domain/ProjectRulesTests.cs` (one `ProjectRules.cs` holds `ProjectName`, `RevisionKind`, `SaveDecision` and `RevisionRule`). `DocumentChecker` builds its JSON schema once per process (JsonSchema.Net registers `$id` globally), and a lone surrogate, which `System.Text.Json` throws on, is reported as `INVALID_UNICODE`. The use cases are one `Application/ProjectsService.cs`; the EF store is `Persistence/ProjectStore.cs`. All endpoint integration tests (US2 – US5) are in `ProjectEndpointsTests.cs`. In the editor, the document source is its own store (`app/projects/documentSource.ts`) instead of a `source` field in `store.tsx`/`ui.tsx`. Opening is `app/projects/projectSession.ts` (tests `tests/unit/app/projects/projectSession.test.ts`, which also cover the dashboard store). The dashboard is one `components/dashboard/Dashboard.tsx`, and its component tests are in `tests/component/projects/ProjectUi.test.tsx`.

**Checkpoint**: US1 + US2 work end to end. A signed-in user manages projects and opens them in the
editor (saving comes in US3).

---

## Phase 6: User Story 3 — Save, autosave and resolve conflicts (Priority: P1)

**Goal**: revision-checked saving, autosave, the save state, conflict resolution, and resuming after
session expiry (FR-021 – FR-027, SC-003, SC-004).

**Independent Test**: spec US3. In two tabs, the second save conflicts, and "Reload" and "Save as
copy" both lose nothing.

### Tests for User Story 3 (write first, see them fail)

- [X] T066 [P] [US3] Write unit tests `PS/tests/ProjectService.UnitTests/Domain/RevisionRuleTests.cs`: a base that differs from the latest gives a conflict carrying the latest number, an identical hash gives unchanged, archived gives refused, and the next number is base + 1
- [X] T067 [P] [US3] Write integration tests `PS/tests/ProjectService.IntegrationTests/SaveRevisionTests.cs`:
  - **New revision**: 201 with N+1 for `manual` and `autosave`, and `updated_at` and `latest_hash` change.
  - **Stale base**: 409 `REVISION_CONFLICT` with `latestRevision`, and the database is unchanged.
  - **Identical document**: 200 `unchanged: true`, and no row is added.
  - **Archived**: 409 `PROJECT_ARCHIVED`.
  - **Refused documents**: 422 and 413 store nothing.
  - **Check order**: as in [contracts/api.md §4](contracts/api.md).
  - **Bytes**: a BOM-prefixed body is stored without its BOM, otherwise byte for byte.
  - **Concurrency**: 50 parallel saves on the same base give exactly one 201, and every other response is 409.
  - **Server budget**: a save of `FX/perf` takes ≤ 300 ms of server time (median of 10, recorded).
- [X] T068 [P] [US3] Write contract tests for `saveRevision` (200, 201, 404, 409 in both codes, 413, 422) in `PS/tests/ProjectService.ContractTests/`
- [X] T069 [P] [US3] Write unit tests `apps/web/tests/unit/app/projects/autosaveController.test.ts` with fake timers, per research R13:
  - **Timing**: the 3 s debounce; at most 60 s during continuous edits.
  - **In-flight saves**: one at a time. An edit during a save schedules the next one.
  - **Retries**: network errors, 5xx and 504 retry after 2, 4, 8, 16 and 30 s, then every 30 s, in state `retrying`. "Saved" is never shown for unsent edits.
  - **Stops**: 409 `REVISION_CONFLICT` leads to `conflict` and stops. `PROJECT_ARCHIVED` leads to `readOnly`. 422 and 413 lead to `refused` and stop.
  - **Session**: a 401 `SESSION_EXPIRED` hands off to the session flow and keeps the edits.
  - **Unchanged**: a 200 `unchanged` leads to `saved`.
- [X] T070 [P] [US3] Write component and unit tests:
  - **`apps/web/tests/component/shell/SaveStatus.test.tsx`**: every text and icon of [contracts/editor-ui.md §4](contracts/editor-ui.md), `role="status"`, reduced motion.
  - **`apps/web/tests/unit/app/registerProjectCommands.test.ts`**: Ctrl+S on a server source sends `kind=manual` with the current `baseRevision` and serializes with `serialize.ts`. The `beforeunload` guard covers unsaved server edits. Nothing is written to browser storage.
  - **Models with validation errors** (FR-027, analysis M4): a model with validation errors (e.g. loaded from `FX/semantic/v006-nul-in-name.json` or a table without a primary key) is saved by Ctrl+S and by autosave like any other. No validation dialog blocks it, and the status reaches "Saved".
- [X] T071 [P] [US3] Write component tests `apps/web/tests/component/dialogs/ConflictDialog.test.tsx`:
  - alertdialog semantics, with focus on "Save as copy";
  - "Reload latest" asks for confirmation, then loads the latest revision;
  - "Save as copy" creates "<name> (copy)" (cut rule) with kind `create` from the local model and navigates to it, and the original is unchanged;
  - Escape keeps the edits, with autosave stopped and the status "Not saved".
- [X] T072 [P] [US3] Write tests `apps/web/tests/component/auth/SignInDialog.test.tsx` and `apps/web/tests/unit/app/projects/resumeAfterSignIn.test.ts`:
  - when the session expires during a pending save, the dialog "Sign in to keep saving" opens;
  - after sign-in the save resumes with the same base and either succeeds or conflicts normally;
  - Cancel keeps the edits and the status "Not saved".
- [X] T073 [P] [US3] Write tests `apps/web/tests/component/shell/ArchivedBanner.test.tsx`: an archived project opens read-only, with the banner and "Restore to list"; editing commands are disabled with the reason; no save or autosave happens; after restoring, editing is enabled.
- [X] T074 [US3] Write the e2e test `apps/web/tests/e2e/mvp2-us3-save-conflict.spec.ts` for US3 acceptance scenarios 1 – 6 and the spec edge cases:
  - manual save;
  - autosave visible within 5 s;
  - two tabs: conflict, then "Save as copy" and "Reload latest";
  - autosave conflict stops autosave;
  - offline: `page.route` aborts project requests, the status shows "Not saved — retrying", and after the route is restored the status shows "Saved";
  - session expiry: the session cookie is removed and the access token expired, the edits are kept, and after signing in the save completes;
  - an archived project opened from its link;
  - a model with validation errors (a table without a primary key, created in the editor) autosaves to "Saved", and reopening the project shows the same model with its issues (FR-027);
  - axe on the dialogs.

### Implementation for User Story 3

- [X] T075 [US3] Implement the `RevisionRule` (Domain) and the `SaveRevision` use case with the guarded update of research R10 (repository `TrySaveAsync` in `PS/src/ProjectService.Infrastructure/Persistence/`), and the endpoint, to pass T066 – T068
- [X] T076 [US3] Implement `apps/web/src/app/projects/autosaveController.ts` and `saveStore.ts` to pass T069
- [X] T077 [US3] Implement `apps/web/src/app/registerProjectCommands.ts` (server save) and `apps/web/src/components/shell/SaveStatus.tsx`, and extend `apps/web/src/app/unsavedGuard.ts` for server sources, to pass T070
- [X] T078 [US3] Implement `apps/web/src/components/dialogs/ConflictDialog.tsx` and the reload and copy flows to pass T071
- [X] T079 [US3] Implement `apps/web/src/components/auth/SignInDialog.tsx` and `apps/web/src/app/projects/resumeAfterSignIn.ts` to pass T072
- [X] T080 [US3] Implement `apps/web/src/components/shell/ArchivedBanner.tsx` and read-only command gating to pass T073 and T074

**As built (Phase 6)**: the save-budget test (median ≤ 300 ms) runs in a serial xUnit collection, because it failed under the parallel load of the other integration tests. The save state is part of `autosaveController.ts` (no `saveStore.ts`); resuming after sign-in is `resume()` there (no `resumeAfterSignIn.ts`). The save status and archived banner are in `components/shell/ProjectStatus.tsx`. Read-only gating is `editorStore.setReadOnly(reason)`: `dispatch` refuses every model change with the reason. The ConflictDialog, SignInDialog and banner tests are in `ProjectUi.test.tsx`; the Save, Save to file and read-only tests are in `tests/unit/app/projectCommands.test.ts`.

**Checkpoint**: US1 + US2 + US3 + US5 core form the shippable MVP 2: no lost edits in any conflict
scenario (SC-003).

---

## Phase 7: User Story 4 — Browse and restore revisions (Priority: P2)

**Goal**: the revision list and restore with confirmation; history only grows (FR-030, FR-031,
SC-009).

**Independent Test**: spec US4. Save three revisions, restore the first, and see a fourth.

### Tests for User Story 4

- [X] T081 [P] [US4] Write integration tests `PS/tests/ProjectService.IntegrationTests/RevisionEndpointsTests.cs`:
  - **List**: newest first, 50 per page with `nextBefore`, and the last page has no `nextBefore`.
  - **Restore**: revision K becomes N+1 with kind `restore` and `restored_from` K. Restoring the latest revision creates an identical revision.
  - **Errors**: a stale base gives 409, an unknown revision 404 `REVISION_NOT_FOUND`, and an archived project 409 `PROJECT_ARCHIVED`.
  - **History**: all earlier revisions are unchanged byte for byte afterwards (SC-009).
  - **Other owners**: every case with another owner's project gives 404.
- [X] T082 [P] [US4] Write contract tests for `listRevisions` and `restoreRevision` in `PS/tests/ProjectService.ContractTests/`
- [X] T083 [P] [US4] Write component tests `apps/web/tests/component/revisions/RevisionPanel.test.tsx` per [contracts/editor-ui.md §5](contracts/editor-ui.md):
  - kind labels, "Show older";
  - the confirmation text, with the unsaved-changes sentence when the project is dirty;
  - Cancel changes nothing;
  - after a restore, the editor loads the new revision and the list refreshes;
  - keyboard operation.
- [X] T084 [US4] Write the e2e test `apps/web/tests/e2e/mvp2-us4-revisions.spec.ts` for US4 acceptance scenarios 1 – 4, with axe on the panel and the confirmation

### Implementation for User Story 4

- [X] T085 [US4] Implement the `ListRevisions` and `RestoreRevision` use cases (reusing `TrySaveAsync` without the identical shortcut) and the endpoints to pass T081 – T082
- [X] T086 [US4] Implement `apps/web/src/components/revisions/RevisionPanel.tsx`, the "Revision history…" command and the restore confirmation to pass T083 – T084

**As built (Phase 7)**: the revision endpoint tests are in `ProjectEndpointsTests.cs`, and the RevisionPanel tests are in `ProjectUi.test.tsx`. The US4, US5 and US6 e2e journeys share one file, `apps/web/tests/e2e/mvp2-us4-us6.spec.ts`.

**Checkpoint**: US4 works. Revision history is append-only in the database and in the UI.

---

## Phase 8: User Story 6 — Local files keep working (Priority: P2)

**Goal**: MVP 1 local save and open work unchanged, signed in or not (FR-053, SC-008).

**Independent Test**: spec US6.

- [X] T087 [P] [US6] Write unit tests `apps/web/tests/unit/app/saveToFile.test.ts`:
  - "Save to file…" on a server source writes a local file through the MVP 1 file service and sends no project request (spied);
  - Open and New from a server project first ask about unsaved changes, then go to `/editor`;
  - on a local source, every MVP 1 command behaves as before.
- [X] T088 [US6] Implement the "Save to file…" command and the switch from a server to a local source in `apps/web/src/app/registerProjectCommands.ts` and `registerFileCommands.ts` to pass T087
- [X] T089 [US6] Make the MVP 1 local-file e2e suites (`us3-save-open.spec.ts` and related) also run signed in. Add a signed-in project in `playwright.container.config.ts` that signs up a fresh user in `globalSetup` and reuses the suites. Add `apps/web/tests/e2e/mvp2-us6-local-files.spec.ts` for US6 AS2 (Save to file from a server project leaves the server revision count unchanged). Both modes must pass (SC-008).

**As built (Phase 8)**: deviation: the full MVP 1 suites still run signed out only; no signed-in Playwright project was added. Signed-in local files are covered by `mvp2-us4-us6.spec.ts` instead: save and reopen a local file at `/editor` (US6 AS1), and Save to file from a server project leaves the revision count unchanged (US6 AS2). The T087 unit tests are in `tests/unit/app/projectCommands.test.ts`.

**Checkpoint**: every MVP 1 test passes signed out (`e2e`) and signed in (`e2e:container`).

---

## Phase 9: User Story 5 — Isolation, complete (Priority: P1)

**Goal**: prove that no operation reaches another user's project (US5, SC-002).

- [X] T090 [US5] Complete `infra/compose/verify-isolation.mjs` so every operation of [contracts/compose-stack.md §4](contracts/compose-stack.md) runs (no `PENDING` left). It must pass against the stack and write `verify-isolation-result.txt`, which is added to `.gitignore`.
- [X] T091 [US5] Write the e2e test `apps/web/tests/e2e/mvp2-us5-isolation.spec.ts`: user B opening user A's `/projects/<id>` link sees "Project not found", and A's dashboard is unchanged afterwards (US5 AS1). Signed out, the link leads to sign-in and then shows "Project not found" for B (spec edge case).
- [X] T092 [US5] Add checks 4 and 5 of [contracts/compose-stack.md §3](contracts/compose-stack.md) to `verify-stack.mjs`:
  - from inside the gateway container, both services give 401 without a credential, and project-service gives 401 without a user token;
  - connected as `projects_app`, changing or deleting revisions is refused.

**As built (Phase 9)**: run on 2026-11-12 against the stack. The isolation suite gives PASS on all 12 rows: eight operations, each 404 `PROJECT_NOT_FOUND` and identical to the random-ID and malformed-ID answers; A's project unchanged; not in B's list; no token gives 401. Checks 4 and 5 are in `infra/compose/verify-mvp2.mjs` (called by `verify-stack.mjs`). Each has a positive control, and the service token and database password are read inside the containers only. The US5 e2e test is in `mvp2-us4-us6.spec.ts`. Signed out, B is sent to sign-in; after signing up, B opens the link again and sees "Project not found".

**Checkpoint**: the isolation suite passes, with every response 404 and identical to an unknown ID.

---

## Phase 10: Polish and cross-cutting concerns

- [ ] T093 (FR-052) Complete check 8 of `verify-stack.mjs`: both services' health endpoints from inside the network, JSON logs with `correlationId`, and traces from both services in the collector's debug output — **Deferred 2026-12-25** (owner decision: v0.7.1 accepted as is; not run)
- [ ] T094 (FR-052, SC-002, SC-008; IV.8) Extend the CI `container` job in `.github/workflows/ci.yml`: — **Deferred 2026-12-25** (owner decision: v0.7.1 accepted as is; not run)
  - build the three new images;
  - the Trivy HIGH/CRITICAL gate on them;
  - `docker compose up --wait`, `verify-stack`, `verify-isolation` and `e2e:container` (with the signed-in project of T089), with the same test limits and `compose-defaults` check as `tools/verify.cmd` (T007).

  Add Docker digest entries for the new base images to `.github/dependabot.yml`.
- [ ] T095 [P] (SC-004, SC-005) Add performance tests in `apps/web/tests/perf/` (run by `playwright.perf.config.ts`): — **Deferred 2026-12-25** (owner decision: v0.7.1 accepted as is; not run)
  - **SC-004**: 40 edits, measuring the time from the last edit until "Saved", p95 ≤ 5,000 ms.
  - **SC-005**: 20 opens of a project created from `FX/perf`, until the canvas shows the model, p95 ≤ 2,000 ms.

  Record the numbers in the perf report.
- [ ] T096 [P] (FR-052; VII.4) Complete the documentation: — **Deferred 2026-12-25** (owner decision: v0.7.1 accepted as is; not run)
  - `IS/README.md` and `PS/README.md`: environment variables, migrate and probe commands, tests, credential volumes and the `down -v` note;
  - `services/api-gateway/README.md`: routes, new environment variables;
  - root `README.md`: architecture ✔ marks for identity-service and project-service, PostgreSQL in the infrastructure line, and sign-in instructions using `localhost`;
  - `.env.example`: only the optional new limits and timeout, no secrets.
- [ ] T097 (SC-001 – SC-009; V.8) Run [quickstart.md](quickstart.md) §2 – §7 (`tools\verify.cmd full`, isolation, manual checks, perf) and record every result, including any failure as it is, in `specs/004-identity-projects/checklists/quickstart-run.md` (V.8) — **Deferred 2026-12-25** (owner decision: v0.7.1 accepted as is; not run)
- [ ] T098 (FR-001 – FR-005, FR-040; X.4) Do the security review (X.4) of the authentication, authorization and cookie code against ASVS L2 V2 (authentication), V3 (sessions) and V4 (access control). Record the findings and fixes in `specs/004-identity-projects/checklists/security-review.md`. — **Deferred 2026-12-25** (owner decision: v0.7.1 accepted as is; not run)
- [X] T099 (I.4) Ask the project owner to accept ADR-0010 and ADR-0011, and change their status to Accepted only after approval (done: both Accepted 2026-11-12)

---

## Dependencies and execution order

### Phase dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: after Setup; blocks every story.
- **US1 (Phase 3)**: after Foundational.
- **US5 core (Phase 4)**: after Foundational. It needs tokens from US1 (T042) only for its e2e use; T048 uses a test key.
- **US2 (Phase 5)**: after US1 (sign-in for the dashboard) and US5 core (authorization before any endpoint).
- **US3 (Phase 6)**: after US2 (open project, document checks).
- **US4 (Phase 7)**: after US3 (reuses `TrySaveAsync` and the save state).
- **US6 (Phase 8)**: after US3 (server source and commands). It can run alongside US4.
- **US5 complete (Phase 9)**: after US4 (every operation exists).
- **Polish (Phase 10)**: after Phase 9.

### Within each phase

Tests come first and must fail, then the implementation, then the checkpoint. New shared document
fixtures are checked by the editor's suite before project-service uses them, so the editor stays the
reference parser.

### Key task dependencies

- T002 → T003, T004 (build settings)
- T010 → T011 → T013 (contracts → generated clients → wrappers)
- T015, T017 → every service endpoint task
- T019 → T020 – T023 (database image used by Testcontainers) → T025
- T022 → T044; T023 → T063
- T027 → T029 (route table before user auth)
- T031 → T047, T064 (router); T032a → T040 and every later e2e task (suite split, `localhost` base URL)
- T042 → T045 (issuer before endpoints); T046 → T064, T079 (session)
- T050, T051 → T063 (authorization before project endpoints)
- T062 → T063, T075 (document checks)
- T075 → T076 – T080, T085
- T052 → T090

## Parallel opportunities

- **Setup**: T002 – T005, T008 and T009 in parallel after T001.
- **Foundational**:
  - service frames: T014/T016 in parallel, then T015/T017;
  - migrations: T020/T021, then T022/T023;
  - gateway (T026 – T029), editor router (T030 – T032) and contracts (T010 – T013) are independent tracks.
- **US1**: tests T033 – T039 in parallel. The service implementation (T041 – T045) and the editor implementation (T046 – T047) run side by side.
- **US2**: T053 – T059 in parallel. T061 – T063 (service) alongside T064 – T065 (editor).
- **US3**: T066 – T073 in parallel. T075 alongside T076 – T080.
- **US4 and US6**: their test tasks are parallel, and the two phases can run side by side.

### Parallel example: User Story 1

```text
T033 Domain tests (IS)        T034 Infrastructure tests (IS)     T035 AuthEndpointsTests (IS)
T036 SecurityTests (IS)       T037 IdentityContractTests (IS)    T038 sessionStore.test.ts
T039 SignInPage/SignUpPage/UserMenu tests
```

## Implementation strategy

### MVP first (US1 + US5 core + US2 + US3)

1. Phase 1 Setup, then Phase 2 Foundational. The stack starts with both databases and services.
2. Phase 3 US1. **Validate**: accounts end to end.
3. Phase 4 US5 core. **Validate**: forged and missing tokens are refused.
4. Phase 5 US2, then Phase 6 US3. **Validate**: no lost edits. This is the shippable MVP 2.

### Incremental delivery

5. US4 (revisions) and US6 (local files), in parallel.
6. Phase 9 proves isolation across every operation.
7. Polish: CI container job, performance evidence, docs, quickstart run, security review, ADR
   acceptance.

### Stop points

Each phase ends at a checkpoint. Implement phase by phase (`/speckit-implement Phase N only`), and
commit only when asked.
