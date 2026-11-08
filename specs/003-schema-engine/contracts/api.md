# Contract: HTTP API (FR-040 – FR-045)

The normative OpenAPI 3.1 document is
[`packages/contracts/openapi/schema-engine.v1.yaml`](../../../packages/contracts/openapi/schema-engine.v1.yaml)
(moved there from this folder by T009). This page explains the
behaviour the schema can't express.

## Endpoints

| Method and path | Request body | Success |
|---|---|---|
| `POST /api/v1/validate` | raw model document, `application/json` | `200` `ValidationResult` (also when the model has errors: validation itself succeeded) |
| `POST /api/v1/generate-sql` | raw model document, `application/json` | `200` `GenerationScript` (`sql` + `warnings`) |
| `GET /health/live` | — | `200 {"status":"ok","service":"schemaforge-api-gateway"}` (engine: `schemaforge-schema-engine`) |
| `GET /health/ready` | — | `200` when ready; `503` otherwise. Gateway: ready only when the engine's `/health/ready` answers 200 within 1 s and the identity file is readable |

The gateway and the engine serve the same `/api/v1` paths. The engine additionally requires
`Authorization: Bearer <service token>` on `/api/v1/*` (not on health endpoints).

## Status codes and error codes

Every non-2xx response body is the envelope `{ code, message, path?, correlationId }`
(Constitution III.6), with `Content-Type: application/json`.

| Status | `code` | Raised by | When |
|---|---|---|---|
| 413 | `DOCUMENT_TOO_LARGE` | gateway (body limit) and engine | body > 10 MB (10 485 760 bytes) |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | gateway | `Content-Type` is not `application/json` |
| 422 | `DOCUMENT_REFUSED` | engine | document fails a parsing stage; adds `reason` (see data-model §2) and, for schema violations, `path` |
| 422 | `MODEL_INVALID` | engine, `generate-sql` only | ≥ 1 validation error; adds `issues` and `summary` |
| 401 | `UNAUTHENTICATED` | engine | missing, malformed or stale service token (never seen by the browser: the gateway maps it, below) |
| 429 | `RATE_LIMITED` | gateway | more than the per-client limit; `Retry-After` set |
| 503 | `ENGINE_UNAVAILABLE` | gateway | engine unreachable, refuses the connection, answers 401 after one token re-read, or answers with 5xx |
| 504 | `ENGINE_TIMEOUT` | gateway | engine doesn't answer within the timeout |
| 500 | `INTERNAL_ERROR` | either | unexpected failure; message is generic, details only in logs |
| 404 / 405 | `NOT_FOUND` / `METHOD_NOT_ALLOWED` | either | unknown path or method |

The gateway passes the engine's 200, 413 and 422 responses through unchanged (status and body),
except that it sets `X-Request-ID`. It never inspects or rewrites the body (Constitution II.4,
FR-042).

## Limits (FR-043)

| Limit | Value | Setting |
|---|---|---|
| Body size | 10 MB, enforced before reading further (gateway) and again by the engine | fixed (matches `MAX_FILE_BYTES`) |
| Rate | 60 requests per minute per client address, both endpoints together | `SF_RATE_LIMIT_PER_MINUTE` (gateway) |
| Engine timeout | 5 s per request | `SF_ENGINE_TIMEOUT_MS` (gateway) |
| Editor timeout | 8 s per request | constant in the editor |

The editor's 8 s timeout exceeds the gateway's 5 s, so the editor normally receives the gateway's
504 and still shows the message within SC-005's 10 s.

## Correlation ID (FR-045)

- Request header `X-Request-ID`. A value matching `^[A-Za-z0-9._-]{1,64}$` is kept; anything else
  (or none) is replaced with a new UUID v4 by the first component that sees it.
- The web container's Caddy already assigns one (feature 002) and forwards it to the gateway with
  `header_up X-Request-ID`. The gateway forwards it to the engine.
- Every response carries `X-Request-ID`; every error envelope carries the same value in
  `correlationId`; both services log it as `correlationId`.

## Service identity (FR-044)

See [compose-stack.md](compose-stack.md#service-identity) and research R8. Contract points:

- The engine compares tokens with a constant-time comparison (`hmac.compare_digest`).
- The token never appears in logs, error messages, telemetry or responses.
- The engine answers `401 UNAUTHENTICATED` with the same body for "missing", "malformed" and
  "wrong", so callers learn nothing about the token.

## Logs (FR-054)

One JSON object per line. Fields at least: `time`, `level`, `msg`, `service`, `correlationId`,
and for request logs `method`, `path` (no query string), `status`, `durationMs`, `bodyBytes`.
Never logged: request or response bodies, model contents, SQL text, header values other than
`X-Request-ID`, the service token. Checked by a test that sends a model with a unique marker
string and asserts that the marker appears in no log line.

## Contract tests (V.4)

- **Engine**: every endpoint, every status in the table, every response body validated against
  the OpenAPI document (`openapi-core`).
- **Gateway**: same, with a stub engine; plus pass-through tests (engine bytes = gateway bytes for
  200, 413, 422).
- **Editor**: the generated client compiles against the document; `pnpm contracts:check` fails on
  drift (III.4).
