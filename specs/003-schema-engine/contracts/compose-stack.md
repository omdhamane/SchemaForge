# Contract: Compose stack changes (FR-044, FR-050 – FR-057)

Extends `specs/002-local-compose-stack/contracts/compose-stack.md`. Commands are unchanged:
`docker compose up --build -d --wait` starts everything; no `.env` and no secret are needed.

## Services after this feature

| Service | Image (build) | Networks | Published | Health check |
|---|---|---|---|---|
| `web` | `apps/web/Dockerfile` | `edge`, `telemetry` | `127.0.0.1:${SF_WEB_PORT:-8080}:8080` | unchanged |
| `api-gateway` | `services/api-gateway/Dockerfile` | `edge`, `internal` | `127.0.0.1:${SF_GATEWAY_PORT:-8081}:8081` | `node -e` fetch of `/health/ready`, 5 s / 2 s / 3, start 10 s |
| `schema-engine` | `services/schema-engine/Dockerfile` | `internal` | none | `python -c` urllib fetch of `/health/ready`, 5 s / 2 s / 3, start 10 s |
| `otel-collector` | `otel/opentelemetry-collector-contrib:<pinned>@sha256:…` | `internal`, `telemetry` | none | none in Compose (no shell in the image); `health_check` extension on `:13133`, probed by `verify-stack.mjs` |
| `sandbox-anchor` | unchanged | `sandbox` | — | — |

The `internal-anchor` service is **removed** (FR-050): `api-gateway`, `schema-engine` and
`otel-collector` now make Compose create `internal`.

`depends_on`: `api-gateway` waits for `schema-engine: service_healthy`; `web` waits for
`api-gateway: service_started` (the editor works without the gateway); nobody waits for the
collector (telemetry is optional at runtime, SC-010).

## Hardening (FR-052, FR-055a)

Every service above: `user: "10001:10001"` (collector: the image's own non-root user `10001`),
`read_only: true`, `cap_drop: [ALL]`, `security_opt: ["no-new-privileges:true"]`, `tmpfs /tmp`,
`restart: unless-stopped`, no bind mounts, no Docker socket. Base images pinned by digest and
scanned by the CI gate (HIGH/CRITICAL with a fix). Runtime images contain no package manager
(research R10). `PYTHONDONTWRITEBYTECODE=1` for the engine (read-only filesystem).

## Networks (FR-050, FR-055a; feature 002 rules)

| Network | `internal:` | Members | Purpose |
|---|---|---|---|
| `edge` | false | `web`, `api-gateway` | browser-facing; Caddy → gateway proxy |
| `internal` | true | `api-gateway`, `schema-engine`, `otel-collector` | service calls; OTLP from gateway and engine |
| `telemetry` | true | `web`, `otel-collector` | OTLP traces from Caddy; collector scrapes Caddy metrics on `web:9180` |
| `sandbox` | true | `sandbox-anchor` | unchanged |

Rule checks: only `api-gateway` joins `edge` and `internal` (rule 2). `web` never joins
`internal`. `schema-engine` isn't on `edge` or `telemetry`, so neither the host, the browser nor
`web` can reach it (SC-007). The collector has no outside access (both its networks are internal)
and no published port.

## Service identity

| Item | Value |
|---|---|
| Volume | `service-identity` (named, local driver) |
| Engine mount | `service-identity:/run/sf-identity` (read-write) |
| Gateway mount | `service-identity:/run/sf-identity:ro` |
| Image preparation | the engine image creates `/run/sf-identity` owned `10001:10001`, mode `0750`, so a new volume inherits that ownership |
| Write | at engine start, before the server listens: 32 random bytes (`secrets.token_bytes`), base64url, written with umask `0337` to a temp file in the same directory, then renamed over `token` |
| Read | gateway reads `SF_IDENTITY_FILE` (default `/run/sf-identity/token`) at start and again after a 401 |
| Rotation | every engine start writes a new token; a request with the old one gets 401 (FR-044) |
| Not used | no environment variable, `.env`, Compose secret or committed value carries the token |

## Web container changes (Article VII item 5)

- Caddyfile: `reverse_proxy /api/* api-gateway:8081` with `header_up X-Request-ID
  {vars.correlation_id}` (the correlation variable from feature 002). The proxy adds no business
  logic and keeps `connect-src 'self'` (FR-006).
- Caddyfile: `tracing` directive (OTLP to `otel-collector`, set through
  `OTEL_EXPORTER_OTLP_ENDPOINT`), and a `metrics` handler on a second listener `:9180` that is not
  published and is reachable only on `telemetry`.
- Health and access-log behaviour from feature 002 unchanged; `/api/*` requests appear in the
  access log with the same filtering (no query, no headers).

## Settings (FR-056; `.env.example`)

| Variable | Default | Service | Meaning |
|---|---|---|---|
| `SF_WEB_PORT` | `8080` | web | unchanged |
| `SF_GATEWAY_PORT` | `8081` | api-gateway | Port on `127.0.0.1` where the API is published |
| `SF_RATE_LIMIT_PER_MINUTE` | `60` | api-gateway | Requests per minute per client address |
| `SF_ENGINE_TIMEOUT_MS` | `5000` | api-gateway | Timeout for one engine call |
| `SF_LOG_LEVEL` | `info` | api-gateway, schema-engine | `debug`, `info`, `warn`, `error` |

Fixed in `compose.yaml`, not user settings: `SF_ENGINE_URL=http://schema-engine:8000`,
`SF_IDENTITY_FILE=/run/sf-identity/token`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318`,
`OTEL_SERVICE_NAME`. Each service's README lists all of its variables (VII.4).

## Telemetry (FR-055, FR-055a)

| Source | Signal | Path |
|---|---|---|
| `web` (Caddy) | traces | OTLP → `otel-collector` over `telemetry` |
| `web` (Caddy) | metrics | collector's Prometheus receiver scrapes `web:9180/metrics` over `telemetry` |
| `api-gateway` | traces, metrics | OTLP/HTTP → `otel-collector:4318` over `internal` |
| `schema-engine` | traces, metrics | OTLP/HTTP → `otel-collector:4318` over `internal` |

- Context propagation: W3C `traceparent` from Caddy → gateway → engine, so one request is one
  trace (SC-010). Server spans carry `schemaforge.correlation_id`.
- Content rule: span and metric attributes never include bodies, model names, SQL or tokens. HTTP
  instrumentation is configured to drop request/response headers except `X-Request-ID`.
- Collector pipeline: receivers `otlp` (HTTP 4318 only; every sender uses OTLP/HTTP, measured in
  T081) and `prometheus`; processors `memory_limiter`, `batch`; exporter `debug` (its own stdout).
  Configuration committed at `infra/otel/collector.yaml` and baked into a derived image
  (`infra/otel/Dockerfile`): Compose file `configs:` are bind mounts outside Swarm, which the
  hardening rules forbid.
- Caddy traces `/api/*` requests only; static files and health checks appear in its request
  metrics, not as spans.
- Collector down: exporters drop after their retry budget; no request fails (SC-010).

## Stack checks (FR-057; `infra/compose/verify-stack.mjs`)

Additions to the existing checks:

| Check | Expectation |
|---|---|
| Published ports | only `web` and `api-gateway`, both on `127.0.0.1` |
| Hardening | the hardening table above for all four services |
| Networks | membership exactly as the network table |
| Engine from host | connection to any engine port fails (nothing published) |
| Engine from `edge` | a probe container on `edge` can't resolve or reach `schema-engine` |
| Engine from `telemetry` | same, from a probe on `telemetry` |
| Engine without identity | a probe on `internal` calling `/api/v1/validate` without or with a wrong token gets 401 |
| Old identity | after `docker compose restart schema-engine`, the previous token gets 401; the gateway still succeeds |
| Outside access | `schema-engine` and `otel-collector` can't reach the internet (positive control from `edge`) |
| Collector health | probe on `internal` gets 200 from `otel-collector:13133` |
| Gateway readiness | `/health/ready` is 503 while the engine is stopped and 200 again within 30 s of its restart |
