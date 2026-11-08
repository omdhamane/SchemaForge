# Feature Specification: Local Docker Compose Stack (first slice)

**Feature Branch**: `002-local-compose-stack`

**Created**: 2026-11-06

**Status**: Draft

**Input**: User description: "Local Docker Compose stack for SchemaForge, first slice. One command (docker compose up) starts the SchemaForge editor from feature 001 on the developer's machine, served from a production build by a web container, so that every feature can satisfy Constitution X.7 and feature 001's "Compose verification pending" item can be cleared. The web container must send the same Content-Security-Policy as the editor's production build as an HTTP header (the meta tag does not cover Web Workers), plus standard security headers (no MIME sniffing, no referrer, no framing, restrictive permissions policy). The CSP must have one source of truth so the dev preview and the container can never drift. The container runs as a non-root user with a read-only filesystem and dropped capabilities, exposes a health check, and is reachable only from the local machine (127.0.0.1). The stack defines separate networks for public edge traffic, internal service traffic, and sandbox traffic, so later services join the right one; internal and sandbox networks have no outside access. Base images are pinned, the image build is reproducible from the lockfile, images are scanned for vulnerabilities in CI, and no secrets are needed. The existing end-to-end and accessibility suites must pass against the containerized editor. Works with Docker Desktop on Windows (WSL2). Out of scope: databases, message brokers, caches, backend services, TLS, and production deployment."

## Context

Constitution v1.0.1 retired the temporary Docker amendment (ADR-0004): Definition of Done item
X.7, "it runs in the local Docker Compose environment", now applies to every feature. Feature 001
(the visual schema editor) was verified natively and carries a tracked "Compose verification
pending" item that must be cleared before the MVP 1 release. This feature creates the local
Compose environment, starting with one web container that serves the editor, and lays down the
network layout later services (gateway, schema engine, sandbox) will join.

## Clarifications

### Session 2026-11-06

- Q: How does Constitution VII.3 (OpenTelemetry traces and metrics) apply to the static web
  container when the stack has no collector? → A: Exempt by ADR until the API gateway, the first
  real service, adds tracing and a collector; JSON logs and health endpoints still apply (FR-016).
  Basis updated after analysis: the exemption now rests on Constitution Article VII item 5
  (v1.0.2, ADR-0005), not on a feature ADR.
- Q: Is running the e2e and accessibility suites against the containerized editor a required CI
  gate? → A: Yes, a required check on every pull request, in Chromium (FR-021).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Start the editor with one command (Priority: P1)

A developer clones the repository on a machine with Docker running, runs one command, and opens
the SchemaForge editor in a browser on their own machine. The editor behaves exactly as the
production build of feature 001: tables, relationships, validation, auto-layout, save and open
all work. One command stops it again.

**Why this priority**: This is the minimum that satisfies Constitution X.7 for feature 001 and
gives every later feature a place to run. Without it, nothing else in this feature has value.

**Independent Test**: On a clean clone, run the start command, open the local address, create
two tables with a relationship, run auto-layout, and save the model; then run the stop command
and confirm nothing is left running.

**Acceptance Scenarios**:

1. **Given** a clean clone and Docker running, **When** the developer runs the start command,
   **Then** the editor is reachable at a local address and shows the empty editor with the
   validation status "Valid".
2. **Given** the stack is running, **When** the developer uses the editor (create tables and a
   relationship, auto-layout, save, open), **Then** every action works as in the production
   build, including auto-layout, which runs in a background worker.
3. **Given** the stack is running, **When** the developer runs the stop command, **Then** the
   web container stops and no container from the stack keeps running.
4. **Given** the developer changed the editor's source code, **When** they rebuild and restart
   the stack with the documented command, **Then** the browser loads the new version, not a
   cached old one.

---

### User Story 2 - Served with the production security policy (Priority: P1)

Every response from the web container carries the editor's Content-Security-Policy as an HTTP
header, together with standard security headers, so that the policy also covers the editor's
background worker. The policy is defined once, so the production build, the local preview server
and the container always send the same policy. The container itself runs with least privilege and
is reachable only from the developer's own machine.

**Why this priority**: The editor's security posture (Constitution IV.8, feature 001 ADR-0002)
depends on the policy being sent as a header; serving the editor without it would make the local
environment weaker than what is tested today. Least privilege and local-only access are required
for any container the project runs.

**Independent Test**: Request the editor page, a script asset, the worker script and a missing
path from the running container and compare their headers with the policy source; inspect the
running container's user, filesystem, and privileges; try to connect from another machine on the
same network.

**Acceptance Scenarios**:

1. **Given** the stack is running, **When** any resource is requested (page, asset, worker
   script, health endpoint, or a missing path), **Then** the response carries the
   Content-Security-Policy and the security headers listed in FR-007.
2. **Given** the policy is changed in its single source, **When** the editor is rebuilt and the
   stack restarted, **Then** the production build, the local preview server and the container
   all send the changed policy, and an automated check confirms they are identical.
3. **Given** the policy in one place were changed by hand so the places disagree, **When** the
   automated checks run, **Then** they fail and name the place that differs.
4. **Given** the stack is running, **When** the container's runtime settings are inspected,
   **Then** it runs as a non-root user, its root filesystem is read-only, all Linux capabilities
   are dropped, and privilege escalation is disabled.
5. **Given** the stack is running, **When** another machine on the same network connects to the
   developer's machine on the editor's port, **Then** the connection is refused.

---

### User Story 3 - Verified, reproducible, and scanned in CI (Priority: P2)

The editor's container image is built in CI from the committed lockfile with pinned base images,
scanned for known vulnerabilities, and the existing end-to-end and accessibility suites run
against the containerized editor. The evidence clears feature 001's "Compose verification
pending" item.

**Why this priority**: The constitution requires image scanning in CI (IV.8) and recorded
evidence (V.8, X.1). It depends on User Stories 1 and 2 existing.

**Independent Test**: Run the CI workflow on a branch; confirm the image build, the vulnerability
scan, and the end-to-end and accessibility suites against the container all report results; then
introduce a deliberately vulnerable or unpinned base image on a test branch and confirm the
pipeline fails.

**Acceptance Scenarios**:

1. **Given** a commit, **When** CI runs, **Then** it builds the image using only the dependency
   versions in the committed lockfile and fails if the lockfile is out of date.
2. **Given** the built image, **When** CI scans it, **Then** the job fails on any known
   vulnerability at or above the agreed severity threshold (FR-020) and publishes the scan report.
3. **Given** the stack runs in CI, **When** the existing end-to-end and accessibility suites run
   against it, **Then** they pass with zero Content-Security-Policy violations and zero WCAG A/AA
   accessibility violations. This job is a required check on every pull request (FR-021).
4. **Given** the same commit is built twice, **When** the editor files inside the two images are
   compared, **Then** they are identical.
5. **Given** the containerized suites pass, **When** feature 001's Definition-of-Done checklist is
   updated, **Then** its "Compose verification pending" item is checked with a link to the
   evidence.

---

### User Story 4 - Networks ready for later services (Priority: P3)

The stack defines three separate networks: an edge network for traffic from the developer's
browser, an internal network for service-to-service traffic, and a sandbox network for
disposable SQL workers. Internal and sandbox networks have no access to the outside world, so
when later features add the gateway, the schema engine and sandbox workers, each one joins the
right network and the isolation rules of Constitution IV.5 hold from the start.

**Why this priority**: No later service exists yet, so this has no user-visible effect today,
but defining the layout now prevents each later feature from inventing its own.

**Independent Test**: Start the stack, attach a throwaway test container to each network, and
check which destinations it can and cannot reach.

**Acceptance Scenarios**:

1. **Given** the stack is running, **When** the networks are listed, **Then** the edge,
   internal and sandbox networks exist and the web container is attached to the edge network
   only.
2. **Given** a test container on the internal network, **When** it tries to reach an address
   outside the machine, **Then** the attempt fails.
3. **Given** a test container on the sandbox network, **When** it tries to reach an outside
   address or any container on the internal network, **Then** both attempts fail.
4. **Given** the networks' documentation, **When** a later feature adds a service, **Then** the
   documentation states which network each kind of service joins and why.

---

### Edge Cases

- **Port already in use**: when Docker refuses the bind, the start command fails with a message
  naming the port and how to choose another one; it does not silently pick a different port. On
  Windows, Docker Desktop can instead publish `127.0.0.1:<port>` even though another program
  already listens on that port on all addresses: the container reports healthy (its health check
  runs inside the container), but the browser reaches the other program. Found on the primary
  machine with an EnterpriseDB web service on 8080 (T021a). So `/health/live` identifies the
  container (`"service":"schemaforge-web"`), and the container test run and
  `infra/compose/verify-stack.mjs` stop within 10 seconds with a message naming the port and the
  fix (`SF_WEB_PORT` in `.env`).
- **Docker not running or not installed**: the documented start command fails fast with Docker's
  own error; the README's troubleshooting section explains the fix for Docker Desktop on Windows.
- **Windows line endings and file sharing**: a clone made on Windows (CRLF checkout) still builds
  and runs; the build does not depend on files outside the build context or on host-installed
  Node.js or pnpm.
- **Stale browser cache after a rebuild**: the editor page is never served from cache without
  revalidation, so a rebuilt editor is always picked up; content-hashed assets may be cached
  long-term.
- **Missing path** (e.g. `/does-not-exist`): returns "not found" with the security headers, not
  the editor page and not a server directory listing.
- **Read-only filesystem**: the web server still starts; any path it must write (temporary files,
  process ID) is a declared temporary location that is discarded when the container stops.
- **Container process crashes or hangs**: if the server process exits, the container is restarted
  automatically (FR-017). If it hangs, the health status turns `unhealthy` within 30 seconds and
  `docker compose ps` shows it; Docker does not restart an unhealthy container, so the developer
  runs `docker compose restart web`, as the Compose README describes.
- **First start without a network connection**: if the base images and dependencies are not yet
  cached, the build fails with a clear error; once built, the stack starts without network access.
- **Health endpoints requested from the browser**: they respond with the same security headers
  and do not reveal versions, paths or other internal details.

## Requirements *(mandatory)*

### Functional Requirements

**Starting and stopping**

- **FR-001**: Developers MUST be able to build and start the stack with a single documented
  command from the repository root (`docker compose up`, adding the build flag after source
  changes).
- **FR-002**: Developers MUST be able to stop the stack with a single documented command that
  leaves no running containers from the stack.
- **FR-003**: The web container MUST serve a production build of the feature 001 editor, built
  inside the image build. The developer's machine needs only Docker; no host Node.js, pnpm or
  browser tooling is required to start the stack.
- **FR-004**: The editor MUST be reachable only through the loopback address `127.0.0.1` on the
  developer's machine. The port MUST default to 8080 and MUST be configurable through an optional
  environment variable documented in `.env.example`.

**Security policy and headers**

- **FR-005**: The Content-Security-Policy the web container sends as an HTTP header MUST equal the
  production build's policy in its header form (the meta-tag form plus header-only directives,
  FR-006). Where it is sent is governed by FR-008.
- **FR-006**: The Content-Security-Policy MUST have exactly one source of truth in the repository.
  The production build's meta tag, the local preview server's header and the web container's
  header MUST all be derived from it, and an automated check MUST fail if any of the three
  differs from the source.
- **FR-007**: Every response MUST also carry these security headers:
  - `X-Content-Type-Options: nosniff` (no MIME sniffing),
  - `Referrer-Policy: no-referrer`,
  - framing denied, both with `X-Frame-Options: DENY` and with `frame-ancestors 'none'` in the
    policy,
  - a `Permissions-Policy` that disables browser features the editor does not use (at least
    camera, microphone, geolocation, payment, USB, and interest-cohort/topics),
  - `Cross-Origin-Opener-Policy: same-origin`.
  The same headers MUST be sent by the local preview server, derived from the same source as the
  policy (FR-006).
- **FR-008**: The headers in FR-005 and FR-007 MUST be present on every response, including error
  responses, health endpoint responses and the worker script.
- **FR-009**: Responses MUST use correct content types. The editor page MUST be served so the
  browser revalidates it on every load; content-hashed assets MAY be cached long-term. Missing
  paths MUST return "not found", never a directory listing.
- **FR-010**: The web container MUST NOT reveal server software names or versions in response
  headers or error pages.

**Least privilege**

- **FR-011**: The web container MUST run as a non-root user.
- **FR-012**: The web container's root filesystem MUST be read-only; any path that must be
  writable MUST be a declared temporary location discarded when the container stops.
- **FR-013**: The web container MUST drop all Linux capabilities, MUST disable privilege
  escalation, and MUST NOT mount the Docker socket or any host directory.

**Health and operability**

- **FR-014**: The web container MUST expose `/health/live` and `/health/ready` (Constitution
  VII.1) and the stack MUST use one of them as the container's health check, so the container
  reports healthy only when it can serve the editor.
- **FR-015**: The web container MUST write access logs as structured JSON lines to standard
  output, each with a `correlationId` (Constitution VII.2): the incoming `X-Request-ID` value when
  present and valid, otherwise a generated one, echoed back in the response's `X-Request-ID`
  header. Logs MUST NOT contain query strings or request bodies.
- **FR-016**: The web container is an edge component that only serves static files, and this
  slice has no telemetry collector. Under Constitution Article VII item 5 (v1.0.2, ADR-0005) it is
  exempt from VII.3 (OpenTelemetry traces and metrics) until the stack has a collector; the feature
  that adds the collector (expected with the API gateway) MUST bring the web container under VII.3.
  FR-014 (health) and FR-015 (JSON logs) apply in full.
- **FR-017**: The stack MUST define a restart policy for the web container so it recovers from a
  crash without manual action, and MUST NOT restart it endlessly when the developer stops the
  stack.

**Networks**

- **FR-018**: The stack MUST define three named networks: `edge` (browser-facing traffic),
  `internal` (service-to-service traffic) and `sandbox` (disposable SQL workers). The `internal`
  and `sandbox` networks MUST have no outside access, and the `sandbox` network MUST be separate
  from `internal` so sandbox workers cannot reach internal services (Constitution IV.5). The web
  container MUST join only the `edge` network. The README MUST state which network each kind of
  service joins.

**Build, supply chain and CI**

- **FR-019**: Every base image MUST be pinned to an immutable digest, with the human-readable
  version alongside it. The image build MUST install dependencies only from the committed
  lockfile and fail if the lockfile does not match the package manifests. Building the same
  commit twice MUST produce identical editor files.
- **FR-020**: CI MUST build the image and scan it for known vulnerabilities on every pull
  request. The scan MUST fail the pipeline on any vulnerability of severity high or critical that
  has a fix available, and MUST publish its report as an artifact. Accepted exceptions, if any,
  MUST be listed in a reviewed file with a reason and an expiry date.
- **FR-021**: The existing end-to-end and accessibility suites MUST be able to run against the
  containerized editor without changes to the tests, and MUST pass there with zero
  Content-Security-Policy violations and zero WCAG A/AA violations. In CI this MUST be a required
  check on every pull request: build the image, start the stack, and run the suites in Chromium
  against it. Firefox continues to run against the preview server in the existing e2e job.
- **FR-022**: The stack MUST NOT require any secret. `.env.example` MUST list every optional
  setting with its default, and no `.env` file is needed to start the stack.
- **FR-023**: The stack MUST work with Docker Desktop on Windows using the WSL2 backend, and with
  Docker Engine on Linux (CI).

**Documentation and evidence**

- **FR-024**: The repository README (or a dedicated Compose README it links to) MUST document:
  prerequisites, start, stop, rebuild after changes, changing the port, viewing logs and health,
  the network layout, and troubleshooting for Docker Desktop on Windows.
- **FR-025**: Feature 001's Definition-of-Done checklist MUST have its "Compose verification
  pending" item checked, with links to the containerized test evidence, once FR-021 passes.

### Key Entities

- **Web container (edge)**: serves the editor's production build and the health endpoints;
  sends the security policy and headers; runs with least privilege; joins only the edge network.
- **Security policy source**: the single definition of the Content-Security-Policy and the
  other security headers, from which the build, the preview server and the container derive
  their headers.
- **Networks**: `edge` (browser-facing), `internal` (service-to-service, no outside access),
  `sandbox` (disposable workers, no outside access, isolated from `internal`).
- **Image**: the built artifact of the web container, pinned base images, built from the
  lockfile, scanned in CI.
- **Evidence**: the scan report and the end-to-end and accessibility results against the
  container, linked from feature 001's Definition-of-Done checklist.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On a machine with Docker running, a developer goes from a clean clone to a working
  editor with one command: within 5 minutes on the first build and within 30 seconds on later
  starts without changes (reference laptop from feature 001).
- **SC-002**: 100 % of the existing end-to-end and accessibility tests pass against the
  containerized editor, with 0 Content-Security-Policy violations and 0 WCAG A/AA violations.
- **SC-003**: 100 % of responses checked (page, assets, worker script, health endpoints, a missing
  path) carry the full set of security headers, and the policy matches its single source exactly.
- **SC-004**: A deliberate mismatch between the policy source and any place that sends the
  policy is detected by the automated checks in 100 % of attempts (one attempt per place).
- **SC-005**: 0 successful connections to the editor from another machine on the same network.
- **SC-006**: The container reports healthy within 30 seconds of starting, and reports unhealthy
  within 30 seconds of its server process failing.
- **SC-007**: 0 successful outbound connections from test containers on the `internal` and
  `sandbox` networks, and 0 successful connections from `sandbox` to `internal`.
- **SC-008**: The merged image has 0 known high or critical vulnerabilities with an available fix
  (excluding listed, unexpired exceptions), and two builds of the same commit contain identical
  editor files.
- **SC-009**: Feature 001's "Compose verification pending" item is closed with linked evidence.

## Assumptions

- **Scope**: one container (the editor's web server) plus the three networks. Databases,
  message brokers, caches, backend services, TLS and production deployment are out of scope, as
  stated. The editor itself is unchanged except where the single policy source requires it.
- **Local HTTP only**: the editor is served over plain HTTP on `127.0.0.1`; browsers treat
  localhost as a secure context, so the File System Access API keeps working. TLS is out of
  scope.
- **Default port 8080**, changeable through an optional environment variable; the existing
  preview server keeps port 4173, so both can run side by side.
- **Docker versions**: Docker Desktop 4.98 (Engine 29.9.2, Compose v5.6.1) with the WSL2 backend
  on the primary Windows machine (ADR-0004); Linux GitHub Actions runners in CI.
- **Developer workflow unchanged**: the fast development server and the existing preview-based
  test runs remain; the Compose stack is an additional, production-like environment.
- **Vulnerability threshold**: high and critical findings with an available fix fail the scan,
  matching the existing dependency audit gate (`--audit-level high`). Findings without a fix are
  reported but do not fail the build.
- **Reproducibility** means the same commit yields the same dependency versions and identical
  editor files. Byte-identical image layers (timestamps, metadata) are not required.
- **Containerized CI runs Chromium only**: Firefox keeps running against the preview server in
  the existing e2e job; the served files and headers are the same, so a second browser against
  the container adds time without new coverage.
- **Constitution IX.1**: Docker Compose is the environment the constitution itself requires
  (X.7). Choosing a web server for the container is an implementation decision for the plan, to be
  recorded in an ADR together with the network layout.
- **Architecture fit**: the network names and roles follow the planned services in the README
  (API gateway on `edge` and `internal`; schema engine and project services on `internal`;
  sandbox workers on `sandbox` only).
