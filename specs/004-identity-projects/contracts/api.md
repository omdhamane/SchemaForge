# Contract: HTTP behaviour of the identity and projects APIs

The machine-readable contracts are the OpenAPI 3.1 documents
`packages/contracts/openapi/identity.v1.yaml` and `projects.v1.yaml` (moved there from this folder in T010). Their relative `$ref` to
`../canonical-schema/v1/canonical-schema.v1.json` resolves from there. This file states the
behaviour that a schema cannot express. Each rule is a contract test (V.4).

## 1. Who checks what

| Check | Gateway | identity-service | project-service |
|---|---|---|---|
| Path in the route table, else 404 `NOT_FOUND` | ✅ | ✅ (own paths) | ✅ (own paths) |
| Body ≤ 10 MB (413), `Content-Type: application/json` for bodies (415) | ✅ | ✅ | ✅ |
| `Origin` equals the request's own origin, when present (403 `ORIGIN_REFUSED`) | ✅ (all `/api/v1/auth/*` and `/api/v1/projects/*`) | — | — |
| Rate limit per client (429 `RATE_LIMITED`, `Retry-After`) | ✅ (R8 table) | — | — |
| Service credential `X-SF-Service-Token` (401 `SERVICE_UNAUTHORIZED`) | adds it; removes any sent by the client | ✅ every non-health request | ✅ every non-health request |
| User access token (401 `NOT_SIGNED_IN` / `TOKEN_EXPIRED`) | ✅ `/auth/me`, `/projects/**` | ✅ `/auth/me` | ✅ every request |
| Owner of the project | — | — | ✅ every request (FR-040) |
| Sign-in and sign-up throttling (429 `SIGN_IN_LOCKED` / `SIGN_UP_LIMITED`) | — | ✅ (R7) | — |
| Document checks (413 / 422 `DOCUMENT_REFUSED`) | size only | — | ✅ (document-checks.md) |

A service verifies the access token itself:

- algorithm `ES256` only;
- key from the JWKS file;
- `iss`, `aud` and `exp` checked, with 30 s skew.

`alg: none`, `HS256`, an unknown `kid` after reloading the JWKS, a wrong `aud` and an expired
token are all refused. An expired token gets `TOKEN_EXPIRED`, everything else `NOT_SIGNED_IN`.

## 2. Headers the gateway controls

| Header | Client → gateway | Gateway → service |
|---|---|---|
| `Authorization` | passed on unchanged | — |
| `X-SF-Service-Token` | **removed** | set to the callee's per-start credential |
| `X-SF-Client-Address` | **removed** | set from the client address (identity only) |
| `X-Request-ID` | kept if well-formed, else generated | set |
| `traceparent` | — | set by the gateway's span |
| `Cookie` | passed on for `/api/v1/auth/*` only | — |
| `Set-Cookie` (response) | — | passed back from identity only; dropped from any other upstream |

## 3. Identity rules

| Case | Status | Code | Message shown by the editor |
|---|---|---|---|
| Sign-up, new email, valid password | 201 + cookie | — | — |
| Sign-up, email taken (case-insensitive, trimmed) | 409 | `EMAIL_UNAVAILABLE` | This email can't be used to create an account. If it's yours, sign in. |
| Email not valid | 422 | `EMAIL_INVALID` (`path` `/email`) | Enter a valid email address. |
| Password < 12 or > 128 code points | 422 | `PASSWORD_LENGTH` (`/password`) | Use 12 to 128 characters. |
| Password in the common list | 422 | `PASSWORD_COMMON` (`/password`) | This password is too common. Choose another. |
| More than 5 sign-ups from one client in 1 h | 429 | `SIGN_UP_LIMITED` | Too many sign-ups from this device. Try again later. |
| Sign-in, wrong password **or** unknown email | 401 | `INVALID_CREDENTIALS` | Email or password is incorrect. |
| Sign-in while the email or client is locked | 429 + `Retry-After` | `SIGN_IN_LOCKED` | Too many attempts. Try again in N minutes. |
| Refresh without a valid session | 401 | `SESSION_EXPIRED` | (editor signs out quietly and keeps the model) |
| Sign-out | 204 always | — | — |

- **Same answer for unknown and known emails**: the 401 and 429 bodies are identical apart from
  `correlationId`. Response time is within the tolerance of R6, and the `Retry-After` value
  depends only on the failure history of the email key.
- **Validation order for sign-up**: email syntax, then password length, then common password,
  then the sign-up limit, then whether the email is taken. A request that is invalid in several
  ways gets the first error.

## 4. Projects rules

| Case | Status | Code |
|---|---|---|
| Unknown ID, malformed ID, or another user's project — every operation | 404 | `PROJECT_NOT_FOUND` |
| Revision number that doesn't exist in an owned project | 404 | `REVISION_NOT_FOUND` |
| Name empty or > 100 code points after trimming, or with control characters | 422 | `NAME_INVALID` (`path` `/name`) |
| Save or restore with `baseRevision` ≠ latest | 409 | `REVISION_CONFLICT`, `latestRevision` |
| Save or restore on an archived project | 409 | `PROJECT_ARCHIVED` |
| Save of a document identical to the latest revision | 200 | `unchanged: true`, nothing stored |
| Document refused (stages 2 – 7) | 422 | `DOCUMENT_REFUSED`, `reason`, `path` for `SCHEMA_VIOLATION` |
| Document > 10,485,760 bytes | 413 | `DOCUMENT_TOO_LARGE` |

- **Order of checks**:
  1. service credential;
  2. access token;
  3. ID shape;
  4. owner lookup (404);
  5. state (archived, 409);
  6. document checks (422);
  7. revision check (409 `REVISION_CONFLICT`).

  So a refused document never reveals anything about a project the caller doesn't own.
- **Cross-user refusals**: logged as `project_access_refused` with the caller's user ID and the
  requested ID (FR-045). The response is identical to an unknown project.
- **Archived projects**: they can be opened (`getProject`, documents, revisions), so the editor can
  show them read-only. They can't be saved or restored until `archived: false`.
- **Duplicate**: allowed for archived projects. The copy is active.

## 5. Errors from the gateway for the new upstreams

| Case | Status | Code |
|---|---|---|
| Upstream did not answer in 5 s | 504 | `UPSTREAM_TIMEOUT` |
| Upstream not reachable | 503 | `SERVICE_UNAVAILABLE` |
| Upstream answered 401 `SERVICE_UNAUTHORIZED` | the credential file is re-read and the request retried once; if it fails again, 503 `SERVICE_UNAVAILABLE` |

## 6. Logs (FR-045, VII.2)

The gateway logs one line per request: `method`, `path` without the query, `status`,
`durationMs`, `correlationId`, `upstream`.

Each service logs one line per request plus the security events of research R16:

| Event | Fields |
|---|---|
| `sign_up` | `userId` |
| `sign_in_succeeded` | `userId` |
| `sign_in_failed` | `emailKey` (first 12 hex characters of the SHA-256), `clientAddress` |
| `sign_in_locked` | same as `sign_in_failed` |
| `sign_up_limited` | `clientAddress` |
| `signed_out` | `userId` |
| `project_access_refused` | `userId`, `projectId` |

Never logged: email addresses, passwords, tokens, cookies, document contents, project names. A
test feeds known secrets through every endpoint and scans the log output for them.
