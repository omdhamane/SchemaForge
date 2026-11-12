# Research: User Accounts and Server-Saved Projects (MVP 2)

Phase 0 of [plan.md](plan.md). Each entry gives the decision, why, and what else was considered.
Requirement IDs refer to [spec.md](spec.md).

## R1 — .NET services and their layout

**Decision**: two ASP.NET Core 10 services (`services/identity-service`,
`services/project-service`). Each has four projects, and dependencies point inward only
(Constitution VI.2):

```text
<Service>.Domain → <Service>.Application → <Service>.Infrastructure → <Service>.Api
```

The services use minimal APIs.

Build settings (`services/dotnet/Directory.Build.props`):

- nullable enabled;
- `TreatWarningsAsErrors`;
- `AnalysisLevel latest-recommended`;
- `InvariantGlobalization`.

Package versions are managed centrally (`Directory.Packages.props`) with
`RestorePackagesWithLockFile`, so OSV can scan `packages.lock.json`.

The services share **no code**, not even helpers (II.3). The service-credential check, JSON logging
and telemetry setup are small, so each service keeps its own copy.

**Rationale**:

- The README's architecture already assigns identity and projects to ASP.NET Core.
- .NET 10 is the current LTS release, and SDK 10.0.403 is installed on the development machine.
- Minimal APIs keep each endpoint small.

**Alternatives**:

- **Controllers**: more ceremony for about 12 endpoints.
- **One shared `SchemaForge.Common` library**: forbidden by II.3.
- **Node services**: contradicts the README's architecture and the user's description.

## R2 — Databases: one PostgreSQL 17 container per service

**Decision**:

- **Containers**: `identity-db` and `project-db`, both built from one thin image
  (`infra/postgres/Dockerfile`, `postgres:17-alpine` pinned by digest).
- **Networks**: each database sits on its own internal network (`identity-data`, `project-data`),
  together with only its service and that service's migrator. So identity-service cannot even
  reach the project database (II.2, FR-043).
- **Roles**: each database has two roles:
  - `<svc>_owner` owns the schema and is used only by the one-shot migrator container
    (`identity-migrate`, `project-migrate`: the service image started with `--migrate`).
  - `<svc>_app` is the service's runtime login role. It has only `SELECT`/`INSERT`/`UPDATE`/`DELETE`
    on its tables, and on `revisions` only `SELECT`/`INSERT`, so history can't be changed even by
    a bug (SC-009).
- **Data access**: EF Core 10 with Npgsql. Migrations are C# migrations applied by `--migrate`.
  The single optimistic-concurrency update (R10) uses `ExecuteUpdate` with a guarded `WHERE`.
- **ADR**: new infrastructure, so this is recorded in ADR-0010 (IX.1).

**Rationale**:

- Separate containers make ownership physical: separate volume, lifecycle and network.
- They match a later production layout, where each service has its own managed database.
- The migrator split keeps DDL rights out of the long-running service.
- PostgreSQL 17 is the version the project already pins (ADR-0009).

**Alternatives**:

- **One PostgreSQL server with two databases**: one container fewer, but both services could
  reach the same server, and a superuser mistake crosses the boundary.
- **Running migrations at service start with the owner role**: the service would hold DDL rights
  for its whole life.
- **Dapper with SQL scripts**: less tooling, but hand-written mapping and migrations.

## R3 — Database credentials without committed secrets

**Decision**: the database image's entrypoint wrapper (`infra/postgres/sf-entrypoint.sh`) works
as follows:

1. **First start**: on a fresh credentials volume it writes random passwords from
   `/dev/urandom` (32 bytes, base64url) to `/run/sf-db/owner/password` and
   `/run/sf-db/app/password`, with mode 0400.
2. **Superuser**: it sets `POSTGRES_PASSWORD_FILE` to a third generated file. The superuser is
   never used from outside the container.
3. **Roles**: the `docker-entrypoint-initdb.d` script creates both roles with those passwords and
   revokes `PUBLIC` rights on the database.
4. **Mounts**: Compose mounts the credentials volume with `volume.subpath` (Docker 26+):
   - the migrator mounts `owner/` read-only;
   - the service mounts `app/` read-only;
   - nothing else mounts it.

Passwords persist with the data volume. If the credentials volume is deleted but the data volume
is kept, the database refuses the new passwords. `docker compose down -v` resets both. The
service READMEs and the quickstart document this.

**Rationale**:

- The stack needs no `.env` and has nothing to commit (FR-051, IV.7).
- Each process sees only the credential it needs.
- This follows the generated-at-runtime pattern of ADR-0007, except that a database password must
  survive restarts, so it is generated once per volume instead of once per start.

**Alternatives**:

- **Passwords in `.env.example` or in Compose**: committed secrets.
- **Per-start rotation with `ALTER ROLE`**: needs the server to run before the entrypoint
  finishes, plus re-reads in the services. That is more moving parts for a local stack.
- **`trust` authentication on the internal network**: no login role at all, which contradicts
  the description and FR-043.

## R4 — Access tokens: ES256 JWT, per-start key, public key shared by file

**Decision**:

- **Signing key**: identity-service creates an ECDSA P-256 key pair in memory at every start
  (`kid` = a random 128-bit value).
- **Public key**: it writes the public key as a JWKS document to `/run/sf-keys/jwks.json` in
  the `identity-public-keys` volume (written to a temp file, then renamed). The gateway and
  project-service mount that volume read-only.
- **Access token**:

  | Item | Value |
  |---|---|
  | Algorithm | `ES256` |
  | `iss` | `schemaforge-identity` |
  | `aud` | `schemaforge-api` |
  | `sub` | user ID (UUIDv7) |
  | `sid` | session ID |
  | `jti`, `iat` | set |
  | `exp` | `iat` + 15 min |
  | Clock skew | 30 s |
  | Other claims | none (no email) |

- **Verifiers**:
  - Gateway: `jose`.
  - project-service: `Microsoft.IdentityModel.JsonWebTokens` with an `IssuerSigningKeyResolver`
    that reads the JWKS file, in its own middleware. **As built**: the JwtBearer authentication
    handler was not needed (no authorization policies), so its package was dropped; the
    validation library and rules are the same.
  - Both accept only `ES256` and re-read the file when they meet an unknown `kid`, at most once
    every 5 s.
  - **Missing or unreadable file** (analysis M3): a verifier starts and stays live, but every
    token is refused with 401 `NOT_SIGNED_IN`, and the file is retried under the same 5 s rule.
    The verifier never falls back to accepting tokens. The editor treats this like an expired
    token, renews once, and then shows the sign-in state.
  - **Start order**: Compose starts project-service and the gateway only after identity-service
    is healthy. identity-service reports ready only after writing the file, so on a normal start
    the file always exists first. The missing-file rule covers a deleted volume or an
    identity-service restart in progress.
  - project-service's `/health/ready` stays tied to its database. A missing key file is logged as
    `jwks_unavailable` once per retry window, and doesn't make project-service unready, so
    `up --wait` doesn't hang on identity.
- **Restart**: after identity-service restarts, old access tokens fail. The editor renews them
  through the session cookie (R5), which lives in the database and survives restarts.
- **ADR**: recorded in ADR-0011.

**Rationale**:

- An asymmetric key means verifiers can't mint tokens.
- A per-start key means nothing to store or commit.
- A file instead of a JWKS endpoint means no extra internal call, so there is no service
  credential to manage for key lookup (IV.1).
- ES256 is built into .NET and `jose`. .NET 10 has no built-in Ed25519.

**Alternatives**:

- **HS256 with a shared secret**: every verifier could mint tokens, and the secret must be shared.
- **A JWKS HTTP endpoint**: an internal call that needs its own identity (IV.1).
- **Opaque tokens checked against identity-service on every request**: a hop on every autosave,
  and project-service would depend on identity at runtime.
- **A persisted signing key**: a secret at rest.

## R5 — Sessions and the renewal cookie

**Decision**:

- **Session record**: sign-up and sign-in create a session row (`sessions`, R10 tables in the
  identity database) with a random 256-bit renewal token. Only its SHA-256 hash is stored.
- **Cookie**: the token is set as `sf_session`:
  - `HttpOnly; Secure; SameSite=Strict`
  - `Path=/api/v1/auth`
  - `Max-Age` = 7 days
- **Renewal**: `POST /api/v1/auth/refresh` returns a new access token and slides the 7-day expiry
  (FR-005).
- **Sign-out**: revokes the session, clears the cookie, and posts `signed-out` on a
  `BroadcastChannel("sf-session")`. Other tabs drop their in-memory token at once (US1 AS5).
- **No rotation**: the renewal token is not rotated on each use. Two tabs renewing at the same
  moment would otherwise race, and a lost response would end the session. The cookie is
  unreadable to scripts, never leaves the `/api/v1/auth` path, and ends on sign-out or after
  7 idle days.
- **CSRF**:
  - `SameSite=Strict`.
  - `form-action 'none'` in the CSP.
  - The cookie endpoints require `Content-Type: application/json`.
  - The gateway refuses a request with an `Origin` header that differs from its own host
    (403 `ORIGIN_REFUSED`).
- **Access token storage**: only in a module variable of the session store (FR-005).
  `localStorage` and `sessionStorage` are never used, and a unit test checks for that.
- **`Secure` over plain-HTTP loopback**: Chromium and Firefox accept `Secure` cookies from
  `http://localhost`. The quickstart and the e2e base URL use `http://localhost:<port>`. The first
  container e2e run also checks `127.0.0.1`. If a browser refuses the cookie there, the README
  says to use `localhost`, and the plan's risk table covers it.

**Rationale**:

- An access token kept only in memory limits the damage of an XSS bug. The strict CSP (no
  `unsafe-inline`) already makes XSS unlikely.
- The HttpOnly cookie gives silent renewal and survives a reload.

**Alternatives**:

- **Rotating refresh tokens**: needs cross-tab locking and grace windows.
- **A cookie-only session, with the cookie as the API credential**: CSRF exposure on every
  project write, and the gateway would need session state.
- **`localStorage`**: tokens readable by any script.

## R6 — Password storage and the common-password check

**Decision**:

- **Hash**: PBKDF2-HMAC-SHA512 with 210,000 iterations (OWASP Password Storage Cheat Sheet), a
  16-byte random salt and a 32-byte output, using `Rfc2898DeriveBytes.Pbkdf2`.
- **Stored format**: `pbkdf2-sha512$210000$<salt b64>$<hash b64>`, so the parameters can be raised
  later and old hashes re-hashed at sign-in.
- **Comparison**: `CryptographicOperations.FixedTimeEquals`.
- **Unknown email**: sign-in for an unknown email verifies the password against a fixed dummy
  hash, so both paths do the same work (FR-003). A test compares the median durations of both
  paths over 50 runs (within 20 %).
- **Length**: counted in Unicode code points after NFC normalization, between 12 and 128.
- **Common passwords**: the password is refused if its lowercase NFC form is in a bundled list of
  the 100,000 most common passwords. The list comes from SecLists
  `Pwdb_top-100000.txt` (MIT licence, source and licence recorded next to the file). It is loaded
  into a `FrozenSet` at start. No network lookups.

**Rationale**:

- PBKDF2 is in the .NET base library (no new dependency).
- OWASP accepts PBKDF2 at this cost.
- The hash takes about 100–200 ms, which also slows guessing.

**Alternatives**:

- **Argon2id**: OWASP's first choice, but it needs a third-party package and 19 MiB per hash
  inside a memory-limited container.
- **ASP.NET Core Identity's `PasswordHasher`**: brings the whole Identity model (users, stores,
  UI conventions) for one function.
- **HIBP range API**: network access from an internal-only service.

**As built (Phase 3)**: no Unicode normalization. The services run with invariant
globalization, and the chiseled runtime image has no ICU, so `string.Normalize` can't produce NFC.
Passwords are counted in code points and hashed exactly as typed; the common-password check
lowercases only. Switching to the larger `-extra` runtime image just for NFC was not worth the
extra attack surface. The NFC test cases were removed rather than left failing.

## R7 — Sign-in and sign-up throttling

**Decision**: identity-service enforces FR-004 itself, in its database, so the limits survive
restarts and stay correct with several instances later.

**Tables**:

- `sign_in_failures`, keyed by SHA-256 of the normalized email and by client address. Keying by
  email hash, not user ID, makes unknown and known emails behave the same.
- `sign_up_attempts`, keyed by client address.

**Rules**:

| Scope | Limit | Result |
|---|---|---|
| Per email | ≥ 5 failures in the last 15 min | locked until 15 min after the 5th failure |
| Per client | ≥ 20 failures in the last 15 min | refused |
| Sign-up, per client | ≥ 5 attempts in the last hour | refused |

**Behaviour**:

- While locked, every attempt is refused before the password is checked, with 429
  `SIGN_IN_LOCKED`, `Retry-After`, and the message "Too many attempts. Try again in N minutes."
  The response is the same for existing and unknown emails.
- A successful sign-in clears that email's failures.
- Rows older than 1 hour are deleted by a background sweep.

**Client address**:

- The gateway sets `X-SF-Client-Address` from `request.ip` and always overwrites any value the
  client sent.
- Fastify trusts one proxy hop (Caddy), so the browser's address comes from Caddy's
  `X-Forwarded-For`.
- identity-service reads the header only on requests that carry the gateway's service credential
  (R9).
- On the local stack every browser is `127.0.0.1`, so the per-client limit is best-effort. The
  per-email lock is the authoritative protection (SC-006).

**Settings** (analysis H1):

- The two per-client limits are environment settings, `SF_SIGN_UP_LIMIT_PER_HOUR` (default 5)
  and `SF_SIGN_IN_CLIENT_FAILURE_LIMIT` (default 20). The per-email lock is fixed.
- All automated runs come from one address. `tools/verify.cmd full` and the CI container job
  raise these limits, and the gateway's `SF_AUTH_RATE_LIMIT_PER_MINUTE`, in the process
  environment only, never in `.env`.
- A separate check proves the defaults are active when nothing is set.
- `/health/ready` reports the effective limits as numbers, with no secrets.

**Alternatives**:

- **Gateway-only counting**: the gateway would need to understand sign-in results, which is
  business logic (II.4).
- **In-memory counters**: reset by a restart.
- **CAPTCHA**: out of scope for local accounts.

## R8 — Gateway changes

**Decision**: the gateway stays a router (II.4) with three upstreams:

| Path | Upstream | User token checked at the gateway | Rate limit per client (env) |
|---|---|---|---|
| `POST /api/v1/validate`, `/api/v1/generate-sql` | schema-engine | no (SQL export works signed out, as in 003) | 60/min (`SF_RATE_LIMIT_PER_MINUTE`, unchanged) |
| `/api/v1/auth/sign-up`, `sign-in`, `refresh`, `sign-out` | identity-service | no | 30/min (`SF_AUTH_RATE_LIMIT_PER_MINUTE`) |
| `GET /api/v1/auth/me` | identity-service | yes | 30/min |
| `/api/v1/projects/**` | project-service | yes | 600/min (`SF_PROJECT_RATE_LIMIT_PER_MINUTE`) |

How it handles requests:

- **Token check**: for the "yes" rows it verifies the `Authorization: Bearer` token (R4). A missing
  or invalid token gets 401 `NOT_SIGNED_IN` before the request is forwarded (FR-041).
- **Forwarding**: the `Authorization` header goes on unchanged, so the service checks it again
  (FR-042). The gateway adds its service credential for that upstream (R9), `X-Request-ID`, the
  trace context, and `X-SF-Client-Address` (identity only).
- **Bodies**: raw bytes, 10 MB limit as before. `Set-Cookie` from identity is passed back
  unchanged.
- **Paths**: matched against a fixed table. Anything else is 404. Path segments are not decoded
  or rewritten.
- **Timeouts**: 5 s per upstream call (`SF_UPSTREAM_TIMEOUT_MS`, default 5000; the engine keeps
  `SF_ENGINE_TIMEOUT_MS`). A timeout gives 504 `UPSTREAM_TIMEOUT`; an unreachable upstream gives
  503 `SERVICE_UNAVAILABLE`.
- **Readiness**: unchanged (engine credential readable). The two new services are Compose
  `depends_on: service_healthy`, so `up --wait` still fails if they don't start.

Autosave can send about 20 requests per minute and the dashboard adds a few, so 600/min leaves room
for several tabs.

**Alternatives**:

- **Gateway session state**: business logic in the gateway.
- **A separate BFF**: one more service, which IX.2 argues against.

## R9 — Service-to-service identity (IV.1)

**Decision**: reuse ADR-0007 for each callee.

- identity-service and project-service each write a fresh 256-bit token at every start to their
  own volume (`identity-service-credential`, `project-service-credential`). The gateway mounts
  each volume read-only.
- The gateway sends the token as `X-SF-Service-Token` and re-reads the file after a 401
  `SERVICE_UNAUTHORIZED`. **As built**: the engine keeps its `Authorization: Bearer` credential
  from ADR-0007 (the plan wrongly said the engine already used `X-SF-Service-Token`); the new
  services need `Authorization` for the user's token, so their credential has its own header.
- Each service compares the token in constant time on every request except `/health/*`. A
  missing or wrong token gets 401 before any other work.
- project-service additionally requires a valid user token (R4) on every endpoint. identity-service
  requires one on `/me`.
- Neither service accepts a user ID from a header or body (FR-040). The owner is always `sub` from
  a verified token.

**Alternatives**:

- **mTLS between containers**: a certificate authority to manage locally. It belongs to a later
  production ADR.
- **One shared token for all services**: one leak opens every service.

## R10 — Project persistence and the revision check

**Decision**: tables are in [data-model.md](data-model.md).

**Ownership**: every query filters on `owner_id = @sub`. The repository interface takes an
`OwnerId` value type on every method, so a call without an owner doesn't compile. A project that
doesn't exist or belongs to someone else gets 404 `PROJECT_NOT_FOUND`, with the same body and
timing (FR-040). Before the project lookup, the only request-dependent work is parsing the path
UUID.

**Save** (one transaction, isolation `READ COMMITTED`):

1. Look up the project for this owner. If there is none: 404. If it is archived: 409
   `PROJECT_ARCHIVED`. So a refused document never reveals anything about another user's project
   ([contracts/api.md](contracts/api.md) §4 gives the order).
2. Run the document checks (R11). If they fail: 422 `DOCUMENT_REFUSED` (or 413), nothing stored.
   Then hash the accepted bytes: SHA-256 of the UTF-8 body after removing one BOM.
3. Update the project's head, then insert the revision:

   ```sql
   UPDATE projects SET latest_revision = latest_revision + 1, updated_at = now()
   WHERE id = @id AND owner_id = @owner AND archived_at IS NULL
     AND latest_revision = @base AND latest_hash <> @hash
   RETURNING latest_revision
   ```

   Then insert `revisions(project_id, number, kind, document, content_hash, size_bytes)`.

4. If the update matched no row, read the project again:
   - none (a race with nothing else, since there is no deletion) or archived: as in step 1;
   - `latest_revision <> @base`: 409 `REVISION_CONFLICT`, with `latestRevision` in the body;
   - same hash: 200 `{ "unchanged": true }`, nothing stored.

**Integrity**: `PRIMARY KEY (project_id, number)` is a second guard against two concurrent
writers. A unique violation is reported as `REVISION_CONFLICT`.

**Restore** (`POST …/revisions/{n}/restore` with `baseRevision`): the same transaction with the
stored document of revision `n` and kind `restore`. It skips the "identical" shortcut, because an
explicit restore of the latest revision is allowed (spec edge case).

**Duplicate**: the new project's revision 1 is the source's latest document (kind `duplicate`).
Import and create work the same way, with kind `import` and `create`. The revision panel shows
`create` as "Created".

**Rationale**:

- A single guarded `UPDATE` is atomic without explicit locks.
- The hash avoids identical revisions (clarification Q2).
- Database privileges make history append-only.

**Alternatives**:

- **`SELECT … FOR UPDATE`**: an extra round trip.
- **`If-Match`/ETag**: HTTP would answer 412, but the constitution requires 409 for revision
  conflicts.
- **PostgreSQL row-level security as a second owner check**: rejected for MVP 2, because it needs
  per-transaction settings through EF Core. Owner filtering plus the cross-user security suite
  (R14) cover FR-040.

## R11 — Document checks in project-service (FR-026)

**Decision**: project-service runs the seven stages of
[003 document-parsing.md](../003-schema-engine/contracts/document-parsing.md) in C#, using
`System.Text.Json` and `JsonSchema.Net` (Draft 2020-12, MIT) against the same
`canonical-schema.v1.json`. The schema is copied into the image at build time, as for the engine.

Differences from the editor are handled explicitly ([contracts/document-checks.md](contracts/document-checks.md)):

- BOM;
- `NaN`;
- duplicate keys (last wins);
- dangerous keys;
- lone surrogates;
- numbers read as doubles;
- the pattern `$`.

Parity is proven with the shared fixtures. A parity test reads
`packages/contracts/fixtures/canonical-schema/v1/` and `document-reasons.json` exactly as the
editor and engine suites do.

What project-service does **not** do:

- Validation rules: saving never blocks on model issues (FR-027).
- Layout reconciliation. It stores the bytes it accepted, unchanged. The editor runs its own
  parser when it loads a revision.

**Alternatives**:

- **Ask the schema engine to check each save**: a runtime dependency and an extra hop on every
  autosave, and project-service would need its own credential towards the engine.
- **No server check**: a crafted request could store a document no editor can open.

## R12 — Editor: routes, session, server documents

**Routes**: a small router of about 80 lines on the History API (`src/app/navigation.ts`), with
no new dependency.

| Route | Signed out | Signed in |
|---|---|---|
| `/` | editor for local files (MVP 1) | dashboard |
| `/sign-in`, `/sign-up` | page | redirect to `/` |
| `/projects/{id}` | sign-in, then back here | editor with that project |
| `/editor` | editor (local) | editor (local), reached from "Open local file" |

Caddy gains a single-page-app fallback (`try_files {path} /index.html` outside `/api/*`,
`/assets/*` and `/health/*`). Vite dev and preview already fall back.

**Session**: a Zustand `sessionStore` with the states `unknown`, `signedOut` and
`signedIn {user, accessToken, expiresAt}`.

- On start, the store tries `refresh` once (cookie).
- It renews 60 s before expiry **only if** there was user input (`keydown`, `pointerdown`,
  `touchstart` on `window`, passive listeners, timestamp only) in the last 15 min (FR-005,
  analysis H4).
- Without input, the token lapses. The next request, which only user actions trigger (autosave
  follows edits, and the dashboard doesn't poll), gets 401 `TOKEN_EXPIRED` and renews then.
- One renewal at a time.
- So the 7-day sliding expiry counts from the last real use, and a forgotten tab ends its session
  after 7 days.
- A 401 `SESSION_EXPIRED` sets `signedOut` but keeps the editor's model and dirty state, and
  shows the sign-in dialog (spec edge case).
- After signing in again, the pending save resumes.

**Clients**: generated from `openapi/identity.v1.yaml` and `openapi/projects.v1.yaml` with
`openapi-typescript` + `openapi-fetch` (III.4), wrapped like `src/lib/api/client.ts`. The wrapper
adds the bearer token, `X-Request-ID`, and the renew-and-retry-once rule.

**Document source**: the editor store gains
`source: { kind: "local", fileName } | { kind: "server", projectId, name, baseRevision, archived }`.

- Save (Ctrl+S) on a server source runs the server save.
- A new "Save to file…" command writes a local file without touching the server project (US6 AS2).
- Local commands stay unchanged.

**Loading**: a server revision is loaded through the existing `parse.ts`, as if it were a file, so
there is one parser in the editor.

**Saving**: the editor serializes with the existing deterministic `serialize.ts`, which the
server's identical check relies on.

**Alternatives**:

- **React Router**: a well-known library, but its loader and data features are unused here.
- **Hash routes**: ugly links, and they don't match "each project has its own link".

## R13 — Autosave and save state

**Decision**: one `autosaveController` per open server project, a pure state machine tested with
fake timers.

**Timing**:

- Saves 3 s after the last edit (debounce).
- During continuous editing, saves at the latest 60 s after the first unsaved edit (FR-024).
- One request in flight at a time. Edits made during a save mark the project dirty again and
  schedule the next save.

**Failures**:

- Network failure, 5xx or 504: retries after 2, 4, 8, 16 and 30 s, then every 30 s, showing
  "Not saved — retrying". It never shows "Saved" for unsent changes (US3 AS6).
- 409 `REVISION_CONFLICT`: autosave stops and the conflict dialog opens (FR-023).
- 409 `PROJECT_ARCHIVED`: autosave stops and the editor switches to the archived banner.
- 422 or 413: autosave stops and the refusal message is shown, so the same document isn't sent
  again.
- 401: the session flow takes over (R12).

**Conflict dialog**:

- "Reload": confirms the discard, then loads the latest revision.
- "Save as copy": creates a project from the local model with kind `create` and the name
  "<name> (copy)", then navigates to it.
- Until the user chooses, the edits stay in the editor.

**Status texts** (FR-025): "Saved HH:MM", "Saving…", "Unsaved changes", "Not saved — retrying".
They are shown in an `aria-live="polite"` status region.

**Unsaved-changes guard**: the MVP 1 `beforeunload` guard also covers server projects (FR-025,
clarification Q5). Nothing is written to browser storage.

## R14 — Testing strategy

| Layer | Tooling | What |
|---|---|---|
| .NET domain + application | xUnit v3, coverlet (80 % line floor on Domain + Application, V.2) | email normalization, password policy, hash format, throttling windows, revision rules, name rules, test-first (V.1) |
| .NET integration | `WebApplicationFactory` + Testcontainers PostgreSQL 17 (the pinned image) | endpoints, migrations, role privileges (app role can't `UPDATE`/`DELETE` revisions, can't create tables), concurrency (50 parallel saves on one base: exactly 1 succeeds) |
| .NET contract | responses validated against the OpenAPI documents (`Microsoft.OpenApi` reader + `JsonSchema.Net`) | every status code of every operation (V.4) |
| .NET parity | shared fixtures | document checks (R11) |
| .NET security | xUnit | missing or wrong service token, missing, expired, wrong-`aud`, wrong-`alg` and `alg:none` tokens, cross-owner on every endpoint, timing parity of sign-in, no password or token in logs |
| Gateway | Vitest + stub upstreams | route table, token check before forwarding, header stripping (`X-SF-Client-Address`, `X-SF-Service-Token` from the client are removed), `Set-Cookie` pass-through, Origin check, limits, contract tests |
| Editor unit | Vitest | navigation, session store (no storage use), API wrapper renew-retry, autosave machine, conflict flows, dashboard filters |
| Editor e2e | Playwright `e2e:container` against the full stack, Chromium + Firefox, axe | US1 – US6 journeys, two-tab conflict, session expiry with edits kept, keyboard-only dashboard (SC-007) |
| Cross-user suite | `infra/compose/verify-isolation.mjs` (Node, against the running stack) | two accounts; every project operation with the other user's IDs, and direct calls to services from inside the network without a credential (US5, SC-002) |
| Stack | `verify-stack.mjs` extended | new containers hardened, networks as designed, no ports, databases unreachable from the gateway, `revisions` append-only |
| Performance | Playwright perf config | SC-004 (autosave ≤ 5 s, p95 over 40 edits), SC-005 (open the 100-table perf fixture ≤ 2 s, p95 over 20 opens) |

MVP 1 local-file tests run unchanged in `e2e` (signed out) and in `e2e:container` (signed in)
(SC-008).

## R15 — Container images

**Service images**:

- Built in an `mcr.microsoft.com/dotnet/sdk:10.0` stage with `dotnet publish -c Release`.
- Run on `mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled`: no shell, no package manager,
  non-root (runs as `10001:10001` in Compose).
- Both images are pinned by digest.
- The Compose health check runs the app in probe mode (`dotnet <Svc>.Api.dll --probe ready`). It
  sends a GET to `127.0.0.1:<port>/health/ready` and sets the exit code, because the image has no
  `wget` or `curl`.

**Database image**: `postgres:17-alpine` with `gosu` removed. The container runs as `70:70` from
the start, so the entrypoint never needs it, and it removes a frequent source of HIGH findings in
the image scan.

**Hardening** (all three images): read-only root filesystem, `cap_drop: ALL`,
`no-new-privileges`, and tmpfs for `/tmp`. The databases also get tmpfs for
`/var/run/postgresql`. Data lives in named volumes.

**Scans**: the HIGH/CRITICAL Trivy gate in CI covers the new images.

## R16 — Observability

**Logs**: `AddJsonConsole` with UTC timestamps.

- A middleware puts `correlationId` (from `X-Request-ID`, validated like the gateway's) into the
  log scope and echoes it.
- One request log line per request, without the query string.
- Security events (FR-045): `sign_up`, `sign_in_succeeded`, `sign_in_failed`, `sign_in_locked`,
  `sign_up_limited`, `signed_out`, `project_access_refused`. Each event logs a user ID or email
  hash, the client address and the correlation ID. Emails, passwords, tokens and cookies are
  never logged, and a test scans log output for them (VII.2).

**Traces and metrics**:

- OpenTelemetry .NET (AspNetCore, HttpClient and Npgsql instrumentation) exports over OTLP/HTTP to
  `otel-collector:4318` (ADR-0008).
- Metrics: `sf.saves` (kind, outcome), `sf.sign_ins` (outcome), and request duration.

**Health**: `/health/live` always answers. `/health/ready` checks the database connection, and
for identity also that the JWKS file was written.

## R17 — Compose topology

**New services**:

- `identity-db`, `identity-migrate` (one-shot), `identity-service`;
- `project-db`, `project-migrate` (one-shot), `project-service`.

**Networks**:

| Network | Members |
|---|---|
| `identity-data` (internal) | identity-db, identity-migrate, identity-service |
| `project-data` (internal) | project-db, project-migrate, project-service |
| `internal` | gateway, schema-engine, identity-service, project-service, otel-collector |

The migrators join only their data network (rule 1, fewest networks). They are one-shot jobs that
log to stdout and send no telemetry.

**Volumes**:

- data: `identity-db-data`, `project-db-data`;
- database credentials: `identity-db-credentials`, `project-db-credentials` (R3);
- service credentials: `identity-service-credential`, `project-service-credential` (R9);
- public keys: `identity-public-keys` (R4);
- existing: `service-identity` (engine).

**Start order**:

1. db (healthy);
2. migrate (completed successfully);
3. identity-service (healthy; ready only after the JWKS file is written);
4. project-service (healthy), which also depends on identity-service being healthy (R4);
5. gateway, which depends on all three backend services being healthy;
6. web (started).

[contracts/compose-stack.md §1](contracts/compose-stack.md) holds the authoritative order.

Published ports are unchanged: web and gateway, on 127.0.0.1 only (FR-050).

The diagram and checks are in [contracts/compose-stack.md](contracts/compose-stack.md).

## R18 — CSP and same origin

No CSP change. The editor calls `/api/...` on its own origin through Caddy, so `connect-src 'self'`
stays as it is. The session cookie is first-party. `form-action 'none'` stays, because the sign-in
and sign-up forms submit through `fetch`, not native form posts. No `'unsafe-inline'` and no
`'unsafe-eval'`.
