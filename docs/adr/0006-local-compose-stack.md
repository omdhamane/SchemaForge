# ADR-0006: Local Compose stack: Caddy web container, single policy source, network layout

- **Status**: Proposed
- **Date**: 2026-11-06
- **Feature**: `specs/002-local-compose-stack` (FR-001 – FR-025)
- **Deciders**: Project owner (Om Dhamane)
- **Constitution**: I.4, II.1, IV.4 – IV.5, IV.8, VII (items 1, 2 and 5), IX.1, X.7
- **Supersedes in part**: ADR-0004 decision 4 ("a `web` container (nginx)"): the web server is
  Caddy, for the reasons below.

## Context

Constitution 1.0.1 made Definition of Done item X.7 ("runs in the local Docker Compose
environment") apply to every feature (ADR-0004). Feature 001's editor was verified natively and
carries a "Compose verification pending" item. Feature 002 creates the local Compose stack,
starting with one container that serves the editor, and lays down the networks later services
will join.

Three decisions shape everything after it:

1. Which web server runs in the container.
2. How the Content-Security-Policy and security headers stay identical in the production build's
   `<meta>` tag, the local preview server, and the container.
3. How the stack's networks are laid out, so the gateway, the domain services and the sandbox
   join the right one later.

## Decision

### 1. Caddy 2 as the web server

The `web` container runs the official `caddy:<version>-alpine` image, pinned by digest, with a
committed Caddyfile (`apps/web/deploy/Caddyfile`).

Why not nginx (as ADR-0004 assumed):

- FR-010 forbids revealing the server software. Stock nginx always sends `Server: nginx`;
  removing it needs the third-party headers-more module, which the official images don't have.
  Caddy removes the header with `header -Server`.
- FR-015 wants JSON access logs with a correlation ID and no query strings or headers. Caddy logs
  JSON natively, and its log field filters plus `log_append` do exactly this. nginx would need a
  hand-written `log_format`.

Measured during planning (research R1, R4, R5, R8), with Caddy 2.11.9 on Docker Engine 29.9.2:

- It starts and serves on port 8080 as user `10001:10001`, with a read-only root filesystem, all
  capabilities dropped and `no-new-privileges`, writing only to a tmpfs. Its file capability is
  `cap_net_bind_service=p` (permitted only), so exec doesn't fail when capabilities are dropped.
- No `Server` header on 200, 404 and health responses. Security headers are present on errors
  through `handle_errors`.
- A valid `X-Request-ID` is echoed back; an invalid one is replaced by a generated UUID.
- Trivy 0.76.2 reports 0 high or critical vulnerabilities with a fix in the base image.

### 2. One source for the security policy

`apps/web/security/policy.json` defines the CSP directives and the other security headers.
`apps/web/security/policy.ts` derives:

- the `<meta>` form (without header-only directives such as `frame-ancestors`, which browsers
  ignore in a meta tag)
- the full header set
- the Caddyfile snippet, generated at image build time

The production build, the preview server and the container all use these derived forms; unit and
e2e tests check each place against the source.

### 3. Networks

| Network    | Outside access | Members                                                         |
| ---------- | -------------- | --------------------------------------------------------------- |
| `edge`     | yes            | Browser-facing containers: `web`; the API gateway later         |
| `internal` | no             | Service-to-service traffic: gateway, domain services, schema engine, orchestrator, their stores |
| `sandbox`  | no             | Disposable SQL workers only                                     |

Rules for later features:

1. A container joins the fewest networks it needs.
2. Only a designated gateway joins both `edge` and `internal`.
3. No container joins both `sandbox` and `internal` unless an ADR approves it.
4. Ports are published on `127.0.0.1` only.

### 4. Observability scope

The `web` container is an edge component that only serves static files. It meets Article VII
items 1 and 2 (`/health/live`, `/health/ready`; JSON access logs with `correlationId`). Under
Article VII item 5 (constitution 1.0.2, ADR-0005) it is exempt from item 3 (OpenTelemetry) until
the stack has a telemetry collector.

### 5. Constitution IX.1

Docker Compose is the environment Article X.7 itself requires. The web server is the only new
runtime component; this ADR records it. No databases, brokers or caches are added.

## Consequences

- One command (`docker compose up`) runs the editor locally from a production build, and a
  required CI job checks the same container (scan, reproducibility, e2e and accessibility suites).
- Changing a security header means editing `policy.json` and rebuilding; nothing else may define
  those values.
- Caddy logs expected warnings at start (no HTTP/2 or HTTP/3 without TLS; admin API disabled).
- The `edge` network gives `web` outbound access it doesn't need. This is accepted for this slice
  and revisited with the API gateway feature.
- Base image digests are updated through Dependabot pull requests, and each update reruns the
  scan.
