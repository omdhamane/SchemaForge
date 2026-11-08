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

All optional. The local stack (`compose.yaml`) sets them; nothing is secret.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SF_ENGINE_URL` | `http://schema-engine:8000` | Base URL of the schema engine |
| `SF_IDENTITY_FILE` | `/run/sf-identity/token` | Service credential written by the engine at its start (read-only for the gateway) |
| `SF_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `PORT` | `8081` | Listening port inside the container |
| `SF_RATE_LIMIT_PER_MINUTE` | `60` | Requests per minute per client address (US3) |
| `SF_ENGINE_TIMEOUT_MS` | `5000` | Timeout for one engine call (US3) |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | unset (no export) | OpenTelemetry collector endpoint (US5) |

The table is completed as the remaining phases add settings
(`specs/003-schema-engine/contracts/compose-stack.md`). The gateway has no database and therefore
no migrations.
