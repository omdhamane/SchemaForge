# ADR-0011: User access tokens, sessions and service credentials for MVP 2

- **Status**: Accepted
- **Date**: 2026-11-10
- **Feature**: `specs/004-identity-projects` (FR-003 – FR-005, FR-040 – FR-042, FR-051; research R4, R5, R8, R9)
- **Deciders**: Project owner (Om Dhamane)
- **Approved**: 2026-11-12 by Om Dhamane (project owner), after the implementation results
- **Constitution**: IV.1 (zero trust; each service authorizes itself), IV.2 (authorization on every project read and write), IV.7 (no committed secrets), IV.8 (ASVS L2)

## Context

Signed-in users call the projects API through the API gateway. The gateway must check who the
user is, but each service must verify the user again and must not trust the gateway alone
(IV.1). The stack must need no secrets (feature 002 FR-022). The editor's CSP forbids
`'unsafe-inline'` and `'unsafe-eval'`, so the design must not depend on weakening it.

## Decision

**Access tokens**

| Item | Value |
|---|---|
| Format | JWT, `ES256` (ECDSA P-256); verifiers accept no other algorithm |
| Key | created in memory by identity-service at every start, with a random `kid`; never persisted |
| Public key | written as a JWKS document to `/run/sf-keys/jwks.json` on the `identity-public-keys` volume (temp file, then rename). The gateway and project-service mount it read-only and re-read it on an unknown `kid`, at most every 5 s. A missing file means every token is refused, never accepted |
| Claims | `iss` `schemaforge-identity`, `aud` `schemaforge-api`, `sub` user ID, `sid` session ID, `jti`, `iat`, `exp` = `iat` + 15 min; no email or other personal data |
| Checked by | the gateway before forwarding `/api/v1/auth/me` and `/api/v1/projects/**`, and again by the service that receives it. The gateway forwards the token unchanged and never creates an identity of its own |
| Browser | held only in page memory; never in `localStorage` or `sessionStorage` |

**Sessions**

| Item | Value |
|---|---|
| Renewal credential | random 256-bit token; only its SHA-256 hash is stored in the identity database |
| Cookie | `sf_session`; `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age=604800` |
| Lifetime | 7 days, sliding with each renewal; the editor renews only after user input in the last 15 minutes, so an untouched tab lets the session lapse |
| Rotation | none. Rotating on every renewal makes tabs race each other and turns a lost response into a forced sign-out; the cookie is unreadable to scripts and never sent outside `/api/v1/auth` |
| Sign-out | revokes the session row, clears the cookie, and tells other tabs over `BroadcastChannel("sf-session")` to drop their token |
| CSRF | `SameSite=Strict`, the CSP's `form-action 'none'`, JSON-only bodies, and the gateway refuses a differing `Origin` with 403 |

**Service credentials**

The pattern of ADR-0007, once per callee: identity-service and project-service each write a fresh
256-bit token at every start to their own volume, which the gateway mounts read-only. The gateway
sends it as `X-SF-Service-Token` (the engine keeps its `Authorization: Bearer` credential from
ADR-0007, because the new services need `Authorization` for the user's token). Each service checks
it in constant time on every non-health request before any other work.

## Alternatives considered

| Option | Why not |
|---|---|
| HS256 with a shared secret | Every verifier could mint tokens, and the secret must be distributed |
| A JWKS HTTP endpoint | One more internal call, which itself needs a service identity (IV.1) |
| Opaque tokens checked against identity-service on every request | A hop on every autosave; project-service would depend on identity at runtime |
| A persisted signing key | A secret at rest |
| Rotating refresh tokens | Cross-tab locking and grace windows for little gain over an HttpOnly, path-limited cookie |
| Cookie-only sessions used as the API credential | CSRF exposure on every project write, and session state in the gateway |
| Tokens in `localStorage` | Readable by any script |
| mTLS between containers | A local certificate authority to manage; belongs to a production ADR |

## Consequences

- No secret exists outside running processes and generated volumes.
- After identity-service restarts, every access token fails once; the editor renews it with the
  session cookie, which survives the restart.
- A stolen access token stays valid for at most 15 minutes after sign-out; the renewal cookie stops
  working at once.
- The `Secure` cookie needs a secure context: `http://localhost` qualifies in Chromium and
  Firefox; the quickstart and the e2e suite use `localhost`, and a test records the behaviour on
  `127.0.0.1`.
