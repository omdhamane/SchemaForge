# Quickstart run log: feature 003

Evidence for [quickstart.md](../quickstart.md) and the tasks that record results here
(Constitution V.8). Each entry says where and when it ran. "Local" means the reference laptop
(Windows 11, Docker Desktop 4.98, Engine 29.9.2).

## §2 Golden SQL on a disposable PostgreSQL 17 (T048, T049, T035a)

**Local, 2026-11-08** — `pnpm sql:verify`:

- PostgreSQL 17.11 in `postgres:17-alpine@sha256:3540c036…` (disposable container, no volume, no
  published port).
- 23 golden scripts applied, 0 failures. For each script the database held exactly the model's
  tables, and every PK, UQ, FK and index name was set explicitly by the script (perf fixture: 100
  tables, 342 names).
- `valid/default-with-backslash` was also applied in a session started with
  `-c standard_conforming_strings=off`. The table was created, `customer` still existed, and the
  default read back as `\';DROP TABLE customer;--`.
- Negative controls (temporary edits, reverted):
  - with the `SET LOCAL standard_conforming_strings` line removed, the off-session run failed
    (syntax error at the injected `;`);
  - with one `CONSTRAINT <name>` removed, the check reported `employee_manager_id_fkey` as a name
    PostgreSQL invented.

**CI `sql-golden` job**: not run yet (runs on the next push to a pull request). The first green run
gets recorded here.

## §3, §6 Full stack and stack checks (T073, T077 – T081)

**Local, 2026-11-08** — `docker compose up --build -d --wait`, then `node infra/compose/verify-stack.mjs`:

- All four services (`web`, `api-gateway`, `schema-engine`, `otel-collector`) are up; the first
  three report healthy, the collector has no Compose health check (ADR-0008) and its
  `health_check` extension answers 200.
- Before the services existed, the extended checks failed on the missing gateway (T073 written
  first). After T074 – T078: exit 0, every check PASS, including:
  - hardening of all four containers (uid 10001, read-only root, `CapDrop ALL`,
    no-new-privileges, no bind mounts; the identity volume is the only mount);
  - published ports: `web` 127.0.0.1:8090 (from `.env`), `api-gateway` 127.0.0.1:8081, engine
    and collector none;
  - exact network membership; `internal`, `sandbox` and `telemetry` have no outside access
    (positive control from `edge`);
  - the engine answers on `internal` (positive control) and cannot be reached from `edge` or
    `telemetry`;
  - the engine refuses no credential and a wrong one (401), accepts the current one (200), writes
    a new one when restarted, then refuses the old one (401) while the gateway still succeeds;
  - `web /api → gateway → engine` returns the script (200);
  - the gateway reports not ready while the engine is stopped and is ready again 2.1 s after it
    restarts;
  - feature 002's web health timing still holds (healthy 7.2 s after start, restarted in 6.1 s,
    hang detected in 20.2 s).
- Found while running: busybox `wget -q` hides the `-S` status line on success, so the probe
  helper reads stderr without `-q`.

## §7 Telemetry (T081, SC-010)

**Local, 2026-11-08**, one request through the web container with `X-Request-ID: qs-1`:

- The collector logged one trace (`f9093c55…`) with four spans in a chain: `schemaforge-web`
  server span → `schemaforge-api-gateway` server span → gateway client span → 
  `schemaforge-schema-engine` server span. The gateway and engine spans carry
  `schemaforge.correlation_id: qs-1`; the web span is linked through the trace.
- No `CREATE TABLE`, model content (`customer`, `formatVersion`), `Bearer` token or
  `authorization` text in the collector's log.
- With the collector stopped, three requests returned 200 and every other service stayed healthy.
- Found while running: Caddy exports OTLP over **HTTP** (it posted to `/v1/traces` on the gRPC
  port and failed). The web container now uses port 4318, the collector's gRPC receiver was
  removed, and Caddy's tracing is limited to `/api/*` (health checks and static files are counted
  by the metrics, not traced).

## Container e2e (T083)

**Local, 2026-11-08** — `pnpm --filter web e2e:container` against the full stack: 72 passed
(feature 002's 64 plus the SQL export journeys; US3 stops and restarts the engine with Compose).
`node infra/compose/check-access-log.mjs`: 428 access lines, 13 for `/api/*`, all well-formed, no
query strings or headers. No SQL, model content or tokens in the gateway's or engine's logs.

## Reproducibility and scans (T074, T075, T082)

**Local, 2026-11-08**:

- `node infra/compose/check-reproducible.mjs`: web 11, api-gateway 4 331 and schema-engine 1 523
  files identical in a second build without cache (after removing pnpm's `.modules.yaml` and
  uv's `uv_cache.json`, both install metadata with timestamps).
- Trivy 0.76.2 (HIGH/CRITICAL with a fix, `.trivyignore.yaml`): 0 findings in
  `schemaforge/schema-engine:local`, `schemaforge/api-gateway:local` and
  `schemaforge/otel-collector:local`.
- hadolint 2.15.1 with `.hadolint.yaml`: no findings in the four Dockerfiles (hadolint 2.12 flags
  `ARG`-based `FROM` lines in all of them, including feature 002's web Dockerfile, which passes in
  CI).

## §8 Performance (T084, SC-001)

**Local, 2026-11-08**, Chromium against the Compose stack
(`SF_SQL_PERF_BASE_URL=http://127.0.0.1:8090 pnpm --filter web perf -g "SQL export"`), clicks one
second apart, time from the click to the complete script in the text area (measured in the page):

| Run | 100 tables / 1,000 columns, p95 (20 runs) | Fixtures, p95 (30 runs) | Result |
|---|---|---|---|
| First (pure-Python schema check) | 1,370 ms | 41 ms | **miss** (target 1,000 ms) |
| After R15 (`jsonschema-rs` for "valid?") | **163 ms** (max 175) | **24 ms** | pass |

Diagnosis before the change, measured:
- The engine's own request time (its `durationMs` log field) was 250 – 570 ms, with spikes to
  1,290 ms; the gateway added nothing measurable, and the browser 15 – 40 ms (serialize, render).
- Natively, the JSON Schema check alone took 140 of the engine's ~150 ms.
- An earlier, apparently bimodal measurement (≈430 / ≈970 ms) was Playwright's `expect` retry
  back-off (100/250/500/1,000 ms), so the spec now times inside the page.

Engine alone (`services/schema-engine/tests/golden/test_perf.py`, median of 5): 174 ms before,
35 ms after (budget 300 ms). Through the gateway with curl: ~250 ms before, ~60 ms after.

## §1, §4, §5, §9 (T087)

**Local, 2026-11-08** (counts from the final `tools\verify.cmd full` run are in the commit's
verification summary):

- §1 unit, parity and golden tests: engine suite green with ≥ 80 % coverage (Phase 2 onward: 97 –
  99 %); editor, gateway and contracts suites green; `pnpm contracts:check` up to date.
- §4 API smoke test through the gateway (127.0.0.1:8081): `valid/minimal` → 200, `sql` equal to
  `fixtures/sql/v1/valid/minimal.sql`, `warnings: []`, `X-Request-ID: qs-1` echoed;
  `semantic/error-and-warning` → 422 `MODEL_INVALID` with SF-V062 then SF-V012; an 11 MB body →
  413.
- §5 editor journeys: `pnpm --filter web e2e:services` (9 passed, native engine and gateway) and
  `pnpm --filter web e2e:container` (72 passed, full stack). The US3 manual check (stop the engine,
  message within 10 s, edit and save, start it, Try again) is automated in both runs.
- §9 `docker compose down` stops everything; the `service-identity` volume holds only the current
  token.

## Verify-run failures diagnosed (2026-11-08, `tools\verify.cmd full`)

1. **`sql-us3-unavailable` (preview) failed in Chromium and Firefox**: the page snapshot showed a
   generated script, not the "unavailable" message. Root cause: a Compose stack left running from
   the T081 – T084 measurements published its gateway on 127.0.0.1:8081, which is where the
   preview's `/api` proxy forwards by default. The preview run reached a real engine, and the test
   didn't check its precondition. Fix: the test first asserts that the proxy answers 502 (no
   gateway) and names the cause otherwise; the default e2e config points the preview's proxy at
   closed port 9, so a running stack can't leak in. Verified with the stack up (2 passed) and with
   the proxy pointed back at 8081 (the precondition fails with its message).
2. **verify-stack "the gateway still succeeds after the engine restarted" → status null**:
   reproduced in 2 of 4 runs after making the check report its error:
   `UND_ERR_SOCKET other side closed`. The gateway never logged those requests and didn't restart,
   so the credential re-read wasn't involved. The request had reused the host-side keep-alive
   socket opened by the port-identity check about a minute earlier, while the script restarted the
   engine and started and removed probe containers; that socket was sometimes closed underneath it
   (Docker Desktop on Windows). Idle time alone (20 – 72 s), probes on `edge`/`internal` alone and
   the engine restart alone did not reproduce it, so the exact Docker trigger is not isolated.
   Fix: the check's API requests use a new connection each time (`http.request` with
   `agent: false`) and report network errors instead of `null`.

## CI failures on PR #5 (2026-11-08)

1. **`sql-golden`: "No such file or directory" on the Unix socket.** The postgres image first runs
   a temporary init server that listens only on the Unix socket, reports "ready to accept
   connections", then shuts down; only the final server listens on TCP (container log: PID 43
   socket only → shut down → PID 1 on 0.0.0.0:5432). Readiness and psql used the socket, so CI
   could pass the check against the temporary server and then hit the restart. Fix:
   `pg_isready` and `psql` connect with `-h 127.0.0.1`. Locally 10 of 10 runs of
   `node infra/sql/verify-goldens.mjs` passed (23 scripts, 0 failures each); the race never showed
   locally before either, so the CI run is the confirmation.
2. **Trivy gate on `schemaforge/web:local`: CVE-2026-78661 (HIGH, `golang.org/x/net` v0.60.0 in
   `usr/bin/caddy`, fixed in 0.62.0).** No fixed image exists: Caddy v2.11.9 is the latest release,
   and its published tags (`2.11.9-alpine`, `2.11-alpine`/`2-alpine`, a rebuild with a different
   digest) all bundle x/net v0.60.0 (`caddy build-info`) and fail the same scan. Accepted in
   `.trivyignore.yaml`, scoped to `usr/bin/caddy`, with the statement "static file server never parses HTML input" and an expiry of 2026-12-08
   (30 days). With the ignore file all four images pass the gate; without it the web image still
   fails (exit 1).
