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
| `GET /health/live` | The process is up |
| `GET /health/ready` | The credential is readable and the engine reports ready within 1 s |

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
