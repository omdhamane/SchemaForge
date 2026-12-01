# API gateway

The browser-facing entry to SchemaForge's services (feature 003, `specs/003-schema-engine/`). It
forwards `/api/v1/*` requests to the schema engine unchanged and adds only routing concerns:
request size and rate limits, timeouts, correlation IDs and the service credential towards the
engine. It contains **no business logic** (Constitution II.4): it never parses, validates or
changes a model.

## Run and test

From the repository root:

```bash
pnpm --filter api-gateway test
```

```bash
pnpm --filter api-gateway build && pnpm --filter api-gateway start
```

## Environment variables

All optional; the local stack (`compose.yaml`) sets them. Nothing is secret.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SF_ENGINE_URL` | `http://schema-engine:8000` | Base URL of the schema engine |
| `SF_IDENTITY_FILE` | `/run/sf-identity/token` | Service credential written by the engine at its start (read-only here; re-read after a 401) |
| `SF_RATE_LIMIT_PER_MINUTE` | `60` | API requests per minute per client address; health checks aren't limited |
| `SF_ENGINE_TIMEOUT_MS` | `5000` | Give up on one engine call after this long (504 `ENGINE_TIMEOUT`) |
| `SF_IDENTITY_URL` | unset: identity routes answer 503 | Base URL of identity-service (stack: `http://identity-service:8080`; feature 004) |
| `SF_PROJECT_URL` | unset: project routes answer 503 | Base URL of project-service (stack: `http://project-service:8080`) |
| `SF_IDENTITY_TOKEN_FILE` | `/run/sf-identity-service/token` | identity-service's per-start credential, sent as `X-SF-Service-Token` (ADR-0011) |
| `SF_PROJECT_TOKEN_FILE` | `/run/sf-project-service/token` | project-service's per-start credential |
| `SF_JWKS_FILE` | `/run/sf-keys/jwks.json` | identity-service's public signing key, for checking access tokens; missing file: every token is refused |
| `SF_AUTH_RATE_LIMIT_PER_MINUTE` | `30` | `/api/v1/auth/*` requests per minute per client address |
| `SF_PROJECT_RATE_LIMIT_PER_MINUTE` | `600` | `/api/v1/projects/*` requests per minute per client address |
| `SF_UPSTREAM_TIMEOUT_MS` | `5000` | Give up on one identity or project call after this long (504 `UPSTREAM_TIMEOUT`) |
| `SF_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `PORT` | `8081` | Listening port inside the container |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | unset: no export | OpenTelemetry collector, OTLP/HTTP (stack: `http://otel-collector:4318`) |
| `OTEL_SERVICE_NAME` | `schemaforge-api-gateway` | Service name in traces and metrics |

In the Compose stack the browser's requests arrive through the web container, so they count as one
client for the rate limit.

## Endpoints

| Path | Purpose |
| --- | --- |
| `POST /api/v1/validate`, `POST /api/v1/generate-sql` | Forwarded unchanged to the engine (contract: `packages/contracts/openapi/schema-engine.v1.yaml`); 413, 415, 429, 503 and 504 are the gateway's own answers |
| `POST /api/v1/import-sql` | Feature 007. Raw `text/plain`, at most 1 MiB (413 `REQUEST_TOO_LARGE` without calling the engine); forwarded unchanged with the same rate limit and 5 s engine timeout. The engine's 422 `SQL_REFUSED` and 504 `IMPORT_TIMEOUT` pass through. |
| `POST /api/v1/auth/sign-up`, `sign-in`, `refresh`, `sign-out` | Forwarded to identity-service with the session cookie and the client address (feature 004; `identity.v1.yaml`) |
| `GET /api/v1/auth/me`, `GET/POST/PATCH /api/v1/projects`, `/api/v1/projects/*` | Access token checked first (401 `NOT_SIGNED_IN` / `TOKEN_EXPIRED`), then forwarded with it unchanged; identity-service and project-service check it again |
| `GET /health/live` | The process is up |
| `GET /health/ready` | The credential is readable and the engine reports ready within 1 s |

Feature 004 rules (`specs/004-identity-projects/contracts/api.md` §1 – §2): a request whose
`Origin` names another site gets 403 `ORIGIN_REFUSED`; `X-SF-Service-Token` and
`X-SF-Client-Address` sent by a client are dropped; `Set-Cookie` is passed back from
identity-service only; identity bodies are limited to 64 KB (413 `REQUEST_TOO_LARGE`).

## Logs and telemetry

One JSON line per request on stdout: `time`, `level`, `msg`, `service`, `correlationId`, `method`,
`path` (no query string), `status`, `durationMs`, `bodyBytes`. Bodies, headers and the credential
are never logged. Traces: a server span per API request (joined to the web container's trace) and
a client span for the engine call, whose W3C context goes to the engine; spans record no headers,
query strings or bodies.

## Container image

`services/api-gateway/Dockerfile` (build context: the repository root): pnpm builds and deploys the
production dependencies; the runtime image has no npm, corepack or yarn and runs as uid 10001. The
gateway has no database and therefore no migrations.
