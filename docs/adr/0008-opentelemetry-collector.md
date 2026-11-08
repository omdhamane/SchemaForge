# ADR-0008: OpenTelemetry Collector in the local stack

- **Status**: Accepted
- **Date**: 2026-11-08
- **Feature**: `specs/003-schema-engine` (FR-055, FR-055a, SC-010; Clarifications Q2)
- **Deciders**: Project owner (Om Dhamane)
- **Approved**: 2026-11-08 by Om Dhamane (project owner), after the implementation results
- **Constitution**: VII.3, VII.5, IX.1 (new infrastructure needs an ADR), IV.8, I.4
- **Builds on**: ADR-0005 (VII scope), ADR-0006 (networks)

## Context

Constitution VII.3 requires every service to emit OpenTelemetry traces and metrics. Feature 003
adds the first two services (API gateway, schema engine). Article VII item 5 says the feature that
adds a telemetry collector must also bring the static web container under VII.3. Without a
collector, emitting telemetry can't be verified, so the spec chose to add one now (Q2).

A collector is new infrastructure, so IX.1 requires this ADR.

## Decision

### 1. Image

`otel/opentelemetry-collector-contrib`, pinned by version and digest (0.165.0 at planning time),
updated through Dependabot like the other base images. The **contrib** distribution is needed for
the Prometheus receiver that scrapes the web container's Caddy metrics; the core distribution has
only OTLP receivers, and Caddy has no OTLP metrics exporter.

### 2. Pipeline (`infra/otel/collector.yaml`)

| Part | Configuration |
|---|---|
| Receivers | `otlp` on HTTP 4318 (all three senders use OTLP/HTTP; the planned gRPC receiver was dropped after measuring Caddy's exporter, see below); `prometheus` scraping `web:9180/metrics` |
| Processors | `memory_limiter`, `batch` |
| Exporters | `debug` only: the collector writes what it receives to its own log output |
| Extensions | `health_check` on 13133 |

Choosing and running a telemetry backend (storage, dashboards, alerts) is out of scope (spec
assumption "Telemetry scope").

### 3. Networks

A new network `telemetry` (`internal: true`), joined only by the collector and the web container.

| Network | Collector | web | gateway | engine |
|---|---|---|---|---|
| `edge` | – | ✔ | ✔ | – |
| `internal` | ✔ | – | ✔ | ✔ |
| `telemetry` | ✔ | ✔ | – | – |

The web container reaches the collector without joining `internal` (ADR-0006 rule 2), and it
can't reach the engine. The collector has no outside access (both networks are internal) and no
published port.

### 4. Health

The collector image is distroless (no shell, no `wget`), so Compose can't run an HTTP health check
inside it. The collector is infrastructure, not a service in Article VII item 5's sense (no
business logic, no API), so VII.1 doesn't apply. Its `health_check` extension is still enabled and
`verify-stack.mjs` checks it from a probe container. No service `depends_on` the collector.

### 5. Hardening

The image's non-root user (10001), `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges`,
configuration baked into a derived image (`infra/otel/Dockerfile`) because Compose file
`configs:` are bind mounts outside Swarm, no published port.

### 6. Content rule

Spans and metrics carry no request or response bodies, model names, SQL text or credentials. HTTP
instrumentation records no headers except `X-Request-ID`. Server spans carry
`schemaforge.correlation_id`.

### 7. Failure behaviour

The SDKs export in batches and drop on failure after their retry budget. A stopped collector
causes no failed request and no unbounded queue (SC-010).

## Measured during planning (research R9)

- Trivy: 0 HIGH/CRITICAL findings with a fix in both `opentelemetry-collector-contrib` 0.165.0
  (501 MB) and the core image 0.165.0 (218 MB).
- `caddy:2.11.9-alpine` includes the `http.handlers.tracing` and `http.handlers.metrics` modules.

## Alternatives considered

| Option | Why not |
|---|---|
| Core collector, web metrics pushed by Caddy | Caddy can't push metrics over OTLP |
| Custom collector build (`ocb`) with only the needed components | Smaller image, but a build pipeline to maintain for one receiver |
| No collector; exporters disabled | VII.3 couldn't be verified, and Article VII item 5 would keep the web container exempt indefinitely |
| A full backend now (Jaeger, Prometheus, Grafana) | Several more components for a single-developer stack; deferred to a later decision |

## Measured results (implementation, 2026-11-08)

Recorded in `specs/003-schema-engine/checklists/quickstart-run.md`.

- **One trace per request**: a request through the web container with `X-Request-ID: qs-1`
  produced one trace of four chained spans: web server span → gateway server span → gateway
  client span → engine server span; the gateway and engine spans carry
  `schemaforge.correlation_id: qs-1`.
- **Content rule**: no SQL, model content, `Bearer` token or `authorization` text in the
  collector's log.
- **Collector down**: three requests returned 200 with the collector stopped; the other services
  stayed healthy.
- **Protocol**: Caddy's tracing exports OTLP over HTTP (it posted to `/v1/traces` on the gRPC port
  and failed), so the web container uses 4318 and the gRPC receiver was removed. Caddy traces
  `/api/*` only.
- **Gateway spans** are created explicitly in Fastify hooks: auto-instrumentation can't patch an
  ES-module app without Node loader hooks.
- **Hardening and isolation**: the collector runs as uid 10001 with a read-only root filesystem
  and no capabilities, joins only `internal` and `telemetry` (no outside access), publishes no
  port, and its health extension answers 200 (`verify-stack.mjs`).
- **Scan**: Trivy reports 0 HIGH/CRITICAL findings with a fix in the derived collector image.

## Consequences

- One more container (about 500 MB image) in the local stack and the CI `container` job, scanned by
  the same gate.
- The web container is under VII.3 from this feature on; its exemption in ADR-0006 §4 ends.
- Telemetry is visible only in `docker compose logs otel-collector` until a backend is chosen.
