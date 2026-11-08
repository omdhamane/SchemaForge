# Research: Schema Engine and PostgreSQL SQL Export

**Feature**: `003-schema-engine` · **Date**: 2026-11-08 · **Spec**: [spec.md](spec.md)

Findings marked **(measured)** were checked on the primary machine (Windows 11, Docker Desktop
4.98, Engine 29.9.2) during planning.

## R1. Schema engine stack

- **Decision**: Python 3.13 with FastAPI and Uvicorn, in `services/schema-engine`, managed by
  `uv` (`pyproject.toml` + `uv.lock`), as the README's architecture table plans. Libraries:
  `jsonschema` (Draft 2020-12) to validate documents against the shared
  `canonical-schema.v1.json`; Pydantic v2 for every boundary model (Constitution VI.3): the
  request model classes are generated from `canonical-schema.v1.json` with
  `datamodel-code-generator` (checked for drift by `pnpm contracts:check`), and the response and
  error models are written against the OpenAPI document; OpenTelemetry SDK with the FastAPI instrumentation and the OTLP
  exporter. Tooling: `ruff` (format and lint), `mypy --strict`, `pytest` with `pytest-cov` (80 %
  floor, Constitution V.2), `openapi-core` for contract tests.
- **Rationale**: matches the planned architecture; generation and validation are pure
  computation on at most 10 MB documents, well within Python's speed (a 100-table model is a few
  thousand objects). `jsonschema` uses the same schema file as the editor's Ajv validator, so
  structure rules can't drift.
- **Order of checks**: the document is first validated with `jsonschema` against the shared schema
  file, so its verdict matches Ajv's exactly, and only then loaded into the generated Pydantic
  models (which can no longer fail). Pydantic alone would be a second interpretation of the
  schema, with its own coercion rules (for example `"1"` to `1` in lax mode).
- **Alternatives**: Pydantic as the only structural validator (rejected for the reason above). A single TypeScript engine shared with the editor (contradicts the
  planned architecture and the parity design, which deliberately has two independent
  implementations checked by shared fixtures).

## R2. API gateway stack

- **Decision**: Node.js 24 with Fastify 5 and TypeScript in `services/api-gateway`, a pnpm
  workspace member. Plugins: `@fastify/rate-limit`; Node's built-in `fetch` (undici) to call the
  engine with a timeout; Fastify's JSON logger (pino) with a `correlationId` field;
  OpenTelemetry Node SDK with HTTP, undici and Fastify instrumentation. Tests: Vitest with
  `fastify.inject`.
- **Rationale**: as planned; a thin router fits Fastify's model. The gateway forwards the raw
  request body untouched: it never parses or changes the model (Constitution II.4), it only
  enforces the size limit.

## R3. Same-origin access from the editor (FR-006)

- **Decision**: the editor calls relative URLs (`/api/v1/...`). In the Compose stack, the web
  container's Caddy proxies `/api/*` to the gateway over the `edge` network. In development and
  in the preview-based e2e job, Vite's `server.proxy` / `preview.proxy` forwards `/api` to
  `http://127.0.0.1:${SF_GATEWAY_PORT:-8081}`. The gateway is also published on
  `127.0.0.1:${SF_GATEWAY_PORT:-8081}` for API clients and tests (FR-051).
- **Rationale**: the CSP keeps `connect-src 'self'` unchanged, so the single policy source needs
  no edit and no port number is baked into the build. Proxying is routing, not business logic.
  When the gateway isn't running (preview job), the proxy returns 502 and the editor shows
  "temporarily unavailable": that makes US-3 testable in the existing e2e job.
- **Alternatives**: cross-origin calls with CORS (needs `connect-src` to list the gateway origin,
  whose port is configurable, so the CSP would depend on runtime settings).

## R4. API shape (FR-040, FR-041)

- **Decision**: one OpenAPI 3.1 document, `packages/contracts/openapi/schema-engine.v1.yaml`,
  for the public API. The engine serves the same paths internally and additionally requires the
  service credential header. Endpoints: `POST /api/v1/validate` and
  `POST /api/v1/generate-sql`, request body = the raw model document (`application/json`), so
  the engine can apply the editor's byte-level rules. Details:
  [contracts/api.md](contracts/api.md).
- **Client generation (Constitution III.4)**: `openapi-typescript` generates the editor's types
  and `openapi-fetch` provides a small typed client; the generated file is part of
  `pnpm contracts:check`, so drift fails CI.
- **Contract tests (V.4)**: the gateway's responses (with a stubbed engine) and the engine's
  responses are validated against the OpenAPI document.

## R5. Document parsing parity (FR-031)

- **Decision**: the engine reproduces the editor's pipeline step by step
  ([contracts/document-parsing.md](contracts/document-parsing.md)). Python's defaults differ from
  JavaScript in three places, so the engine sets them explicitly:
  - decode with `utf-8-sig` in strict mode: the editor's `TextDecoder` drops a leading BOM, and
    Python's plain `utf-8` keeps it, which then fails the JSON parse;
  - reject `NaN`, `Infinity` and `-Infinity` (`parse_constant` raises): Python's `json` accepts
    them, `JSON.parse` doesn't;
  - drop `__proto__`, `constructor` and `prototype` keys at every depth with an
    `object_pairs_hook`, as the editor's reviver does.
  Lone surrogates are detected after parsing by encoding every string (keys and values) as
  strict UTF-8, matching `isWellFormed()`.
- **Rationale**: these are exactly the places where "the same rules" would silently diverge.

## R6. Ordering and comparison parity (FR-012, FR-032)

- **Decision**: wherever the editor orders strings by UTF-16 code units (`compareCodeUnits`),
  the engine sorts with the key `s.encode("utf-16-be")`, which yields code-unit order. Python's
  default string order is by code point, which differs for characters above U+FFFF.
  Case-insensitive comparison uses `str.lower()`, which matches JavaScript's `toLowerCase()`
  including final sigma and `İ`. Trimming uses the explicit ASCII-whitespace regex from the
  validation catalogue. Byte limits use `len(s.encode("utf-8"))`.
- **Rationale**: the shared naming and validation contracts already pin these semantics; this
  maps them onto Python precisely. Non-ASCII semantic fixtures exist and new ones cover astral
  characters (data-model.md, fixtures).

## R7. SQL generation rules (FR-010 – FR-023)

- **Decision**: the statement layout, ordering, quoting and type mapping in
  [contracts/sql-generation.md](contracts/sql-generation.md):
  - one transaction, LF line endings, a header without variable content;
  - tables in topological order of non-cyclic foreign keys, ties by (lowercase name, name, ID);
  - each table's indexes right after it;
  - cyclic foreign keys via `ALTER TABLE` at the end, by ID.
  Cycles are found as strongly connected components (Tarjan) of the table graph: an FK is
  "cyclic" when child and parent are in the same component (this includes self-references).
- **Golden files**: `packages/contracts/fixtures/sql/v1/<fixture>.sql` for every fixture without
  errors (valid fixtures, warning-only semantic fixtures, the perf fixture). New fixtures for
  cycles, multiple cycles, injection-style names and astral characters.
- **Rationale**: dependency order with a deterministic tie-break, plus explicit `ALTER TABLE`
  for cycles, is the standard approach and keeps output stable when unrelated tables change.

## R8. Service identity without secrets (FR-044; Clarifications Q1)

- **Decision**: the engine generates a 256-bit random token **at every start** and writes it
  atomically to `/run/sf-identity/token` (mode `0440`, owner `10001:10001`) on a named volume
  `service-identity`. The gateway mounts the volume read-only (same uid/gid) and sends
  `Authorization: Bearer <token>` on every engine call; it re-reads the file when the engine
  answers 401, so an engine restart needs no gateway restart. The engine compares in constant
  time and never logs the token. Recorded in ADR-0007.
- **Measured**: with two non-root, read-only-root containers, the writer produced a new token on
  each start, the file was `-r--r----- 10001 10001`, a read-only mount could read it, and a
  container running as another uid got "Permission denied". The volume takes its ownership from
  the engine image's pre-created `/run/sf-identity` directory.
- **Rationale**: nothing is committed or supplied by the user (feature 002 FR-022 holds); a
  credential from an earlier start stops working because the file is overwritten. A token in a
  header over the internal network is proportionate for a local stack; mTLS can replace it when
  services leave the developer's machine.
- **Alternatives**: an init container writing the token (one more container; tmpfs volumes are
  not shared across a finished init container); a fixed development token (a committed
  secret-looking value); HMAC-signed requests (stronger against replay, more code; reconsider
  with remote deployment).

## R9. Telemetry collector (FR-055, FR-055a; Clarifications Q2)

- **Decision**: add the OpenTelemetry Collector, **contrib** distribution
  (`otel/opentelemetry-collector-contrib`, 0.165.0 at planning time, digest-pinned):
  - OTLP receiver for traces and metrics, on both HTTP (4318) and gRPC (4317), because Caddy's
    exporter protocol is set through the standard `OTEL_EXPORTER_OTLP_*` variables and is
    confirmed during implementation;
  - Prometheus receiver to scrape the web container's Caddy metrics;
  - `debug` exporter to its log output; a `batch` processor; memory limiter.
  Recorded in ADR-0008 (Constitution IX.1).
- **Web container (Article VII item 5)**: Caddy's built-in `tracing` handler (OTLP) and
  `metrics` handler **(measured: both modules present in `caddy:2.11.9-alpine`)**. Metrics are
  served on a second listener (`:9180`) only on the telemetry network, not through the published
  port.
- **Networks**: a new `telemetry` network (`internal: true`) joined by the collector and the web
  container. The collector also joins `internal` (to receive from gateway and engine). The web
  container joins `edge` and `telemetry`, never `internal`; only the gateway joins `edge` and
  `internal` (feature 002 rule 2 holds). The engine is not on `telemetry`, so the web container
  can't reach it.
- **Measured**: Trivy reports 0 HIGH/CRITICAL findings with a fix for both the contrib (501 MB)
  and core (218 MB) collector images.
- **Rationale**: contrib is needed for the Prometheus receiver (web metrics); core has only OTLP.
  The debug exporter keeps this slice free of a telemetry backend, as the spec scopes.
- **Health**: the collector image has no shell, so Compose can't run an HTTP health check in it.
  The collector is infrastructure, not a service in Article VII item 5's definition (no business
  logic, no API), so VII.1 doesn't apply; its `health_check` extension is still enabled and
  checked by `verify-stack.mjs` from a probe container.
- **Collector down**: the SDKs batch and drop on export failure; request handling is unaffected
  (tested: SC-010).
- **Alternatives**: the core collector plus Caddy pushing metrics (Caddy has no OTLP metrics
  exporter); a custom collector build with `ocb` (smaller image, but a build pipeline for one
  receiver).

## R10. Runtime images and the scan gate

- **Decision**: multi-stage builds. Runtime bases `node:24-alpine` and `python:3.13-alpine`,
  digest-pinned, with the bundled package managers removed in the runtime stage: npm, corepack
  and yarn for Node; pip, setuptools and ensurepip for Python. Dependencies are installed in the
  build stage (pnpm for the gateway, `uv sync --frozen` into a virtualenv for the engine) and
  copied over.
- **Measured**: the stock images fail the gate: `python:3.13-alpine` has 5 HIGH findings with a
  fix (in pip's vendored `msgpack` and `urllib3`, and in `setuptools`), and `node:24-alpine` has 6
  (in npm's bundled `brace-expansion` and `undici`). With the package managers removed, both
  scan clean (0), and `node` 24.22.2 and `python` 3.13.18 still run.
- **Rationale**: runtime images need no package manager; removing them also shrinks the attack
  surface.

## R11. Golden SQL verified on a disposable PostgreSQL 17 (FR-060; Clarifications Q3)

- **Decision**: a CI job `sql-golden` with a `postgres:17-alpine` service container (digest-
  pinned). For each golden file it creates a fresh database, applies the script with
  `psql -v ON_ERROR_STOP=1 --single-transaction`, then lists `pg_constraint` and `pg_indexes`
  names and fails if any name doesn't appear as an explicit name in the script. Locally the same
  check runs with `pnpm sql:verify` against a throwaway container (`docker run --rm`, no volume).
  Recorded in ADR-0009.
- **Rationale**: proves the scripts are valid PostgreSQL 17 and that the database invented no
  names (SC-006, SC-009). Only engine-generated scripts from committed fixtures run, in a database
  that exists for seconds, so Constitution IV.3 holds. PostgreSQL 17 doesn't record `NOT NULL` as
  named constraints, so the name check covers PK, UQ, FK and indexes.

## R12. Editor integration

- **Decision**:
  - a `sql.generate` command (header button "Generate SQL", command palette, shortcut
    `Ctrl/Cmd+Alt+G`; `Ctrl/Cmd+Shift+G` is "find previous" in browsers);
  - a preview dialog with a read-only monospace text area, "Copy" (Clipboard API) and
    "Download" (Blob download, `<model>.sql`);
  - a refusal view listing issues, reusing feature 001's issue activation;
  - an unavailable state with "Try again".
  The editor's request timeout is 8 s and the gateway's engine timeout 5 s, so the message
  appears within SC-005's 10 s even when the engine hangs.
- **Rationale**: reuses existing patterns (command registry, dialogs, issue focus), with no new
  dependency except the generated client.

## R13. Constitution items specific to this feature

- **II.1**: each service owns its Dockerfile, contract and tests: `services/api-gateway`,
  `services/schema-engine`; CODEOWNERS gains both.
- **II.4**: the gateway forwards bytes; it never parses the model (enforced by a test that sends
  invalid JSON through the gateway and expects the engine's verdict).
- **III.1 – III.6**: `/api/v1`, OpenAPI 3.1, a generated client, the error envelope, 422 for
  validation failures.
- **IV.1**: per-start service credential (R8). **IV.3**: the engine has no database driver, and
  a test checks that its dependency list contains none.
- **V.3**: golden SQL files plus a determinism property test (generate 100 times, shuffle input
  arrays where order isn't semantic, same bytes).
- **V.6**: negative tests: missing or old credential, injection-style names, oversized documents,
  timeouts, rate limits.
- **VII.1 – VII.4**: health endpoints, JSON logs with `correlationId`, OpenTelemetry via the
  collector, READMEs with environment variables. **VII.5**: the web container comes under VII.3
  here.
- **IX.1**: ADR-0008 (collector) and ADR-0009 (CI test database).

## R14. Characters PostgreSQL can't accept (U+0000)

- **Finding**: PostgreSQL rejects the NUL character (U+0000) anywhere in SQL text, including
  quoted identifiers and string literals. The shared catalogue only warns about such a name
  (SF-V004, "requires quoting"), and a string default containing it passes SF-V040. A model that
  the catalogue calls error-free would then produce a script that PostgreSQL refuses, against
  FR-021 and SC-009.
- **Decision**: add one shared rule, **SF-V006** (error, any named element): "Name contains a
  character PostgreSQL does not accept (U+0000)", and extend **SF-V040** so a string default
  containing U+0000 is not an allowed literal. Both engines implement the change in this feature,
  the catalogue (`specs/001-visual-schema-editor/contracts/validation-rules.md`) and semantic
  fixtures are updated, and parity tests cover it. SF-V004 is not reported on a name that has
  SF-V006.
- **Rationale**: the editor and engine must agree (FR-030), so the fix belongs in the shared
  catalogue, not only in the generator. Other control characters are valid in quoted identifiers
  and literals and need no rule.

## R15. Schema validation speed (found in T084)

- **Finding**: on the 100-table / 1,000-column model, the pure-Python `jsonschema` check took
  140 of the engine's 150 ms natively and 250 – 1,300 ms inside the Alpine container, which made
  the browser's p95 miss SC-001 (1,370 ms against 1 s). Validation, planning and rendering took
  about 20 ms together.
- **Decision**: stage 7 asks `jsonschema-rs` (Rust, draft 2020-12) whether the document is valid;
  only an invalid document goes through the Python `jsonschema` validator, which stays the
  reference for the reported path and message. `jsonschema-rs` already treats a pattern's final
  `$`, integral floats, booleans and infinities as JavaScript does; a differential test requires
  both validators to agree on every shared fixture.
- **Measured**: engine median 174 → 35 ms natively; request through the gateway ~250 → ~60 ms in
  the container; browser p95 for the 100-table preview 1,370 → 163 ms (quickstart-run.md).
