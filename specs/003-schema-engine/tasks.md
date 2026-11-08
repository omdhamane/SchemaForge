---
description: "Task list for feature 003: schema engine and PostgreSQL SQL export"
---

# Tasks: Schema Engine and PostgreSQL SQL Export

**Input**: Design documents from `specs/003-schema-engine/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Required. Constitution V.1 (validation and DDL generation test-first), V.3 (golden,
deterministic), V.4 (contract tests), V.5 (e2e per journey), V.6 (negative security tests). In
every phase, write the test tasks first and see them fail before the implementation tasks.

**Organization**: Tasks are grouped by user story (spec priorities: US1, US2 = P1; US3, US4 = P2;
US5 = P3).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: User story the task serves (US1 – US5); none in Setup, Foundational and Polish

## Path conventions

- Engine: `services/schema-engine/` (Python package `src/schema_engine/`, tests in `tests/`)
- Gateway: `services/api-gateway/` (`src/`, `tests/`)
- Editor: `apps/web/` (existing feature 001 layout: `src/app/`, `src/components/`, `src/domain/`,
  tests in `tests/unit`, `tests/contract`, `tests/e2e`)
- Shared contracts and fixtures: `packages/contracts/`
- Fixture root below: `FX = packages/contracts/fixtures/canonical-schema/v1`

---

## Phase 1: Setup (shared infrastructure)

**Purpose**: Project skeletons, workspace wiring, ownership, CI stubs, decision records.

- [X] T001 Add `"services/*"` to `pnpm-workspace.yaml` packages and add `/services/api-gateway/` and `/services/schema-engine/` lines (owner `@omdhamane`) to the root `CODEOWNERS`
- [X] T002 [P] Create the engine project `services/schema-engine/pyproject.toml` (Python `>=3.13,<3.14`; deps `fastapi`, `uvicorn`, `pydantic>=2`, `jsonschema`, `opentelemetry-sdk`, `opentelemetry-instrumentation-fastapi`, `opentelemetry-exporter-otlp-proto-http`; dev deps `pytest`, `pytest-cov`, `httpx`, `openapi-core`, `ruff`, `mypy`, `datamodel-code-generator`), ruff and mypy `--strict` config, `src/schema_engine/__init__.py`, an empty `tests/` tree (`unit/`, `parity/`, `golden/`, `contract/`, `security/`), and generate `uv.lock` with `uv lock`
- [X] T003 [P] Create the gateway package `services/api-gateway/package.json` (name `api-gateway`, `"type": "module"`, scripts `build`, `typecheck`, `test`, `start`; deps `fastify@5`, `@fastify/rate-limit`, OpenTelemetry Node SDK packages; dev deps `vitest`, `typescript`), `tsconfig.json` (strict, extends the repo base), `src/` and `tests/` folders, and update `pnpm-lock.yaml` with `pnpm install`
- [X] T004 [P] Add `services/schema-engine/README.md` and `services/api-gateway/README.md` skeletons: purpose, how to run and test, an environment-variable table to be completed per [contracts/compose-stack.md](contracts/compose-stack.md#settings-fr-056-envexample) (Constitution VII.4)
- [X] T005 Add an `engine` job to `.github/workflows/ci.yml` that installs `uv`, runs `uv sync --frozen`, `ruff format --check`, `ruff check`, `mypy --strict src`, and `pytest --cov=schema_engine --cov-fail-under=80` in `services/schema-engine`; make sure the existing `quality` job runs the gateway's typecheck and tests through `pnpm -r`, and the OSV dependency scan includes `services/schema-engine/uv.lock`
- [X] T006 [P] Draft `docs/adr/0007-per-start-service-identity.md` (Status: Proposed) from research R8 and [contracts/compose-stack.md](contracts/compose-stack.md#service-identity)
- [X] T007 [P] Draft `docs/adr/0008-opentelemetry-collector.md` (Status: Proposed) from research R9: contrib image, OTLP gRPC + HTTP, Prometheus receiver for Caddy, `telemetry` network, no Compose health check (VII.5 infrastructure), debug exporter only
- [X] T008 [P] Draft `docs/adr/0009-disposable-postgresql-for-golden-sql.md` (Status: Proposed) from research R11, stating why Constitution IV.3 holds

**Checkpoint**: `pnpm install`, `uv sync`, and the empty test suites run; CI has the new job.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: Contracts, generated code, the engine's document parsing, validation and naming
(with parity tests), service identity, and the gateway's pass-through. Every story depends on
this phase.

**⚠️ CRITICAL**: No user story work starts before this phase is complete.

### Contracts and generated code

- [X] T009 Move [contracts/openapi.v1.yaml](contracts/openapi.v1.yaml) to `packages/contracts/openapi/schema-engine.v1.yaml` (drop the "Draft" comment; keep the `$ref` to `../canonical-schema/v1/canonical-schema.v1.json`) and add a contracts test `packages/contracts/tests/openapi.contract.test.ts` that parses it as valid OpenAPI 3.1 and resolves every `$ref`
- [X] T010 Extend `packages/contracts/scripts/generate.ts` to generate (a) the editor client types `apps/web/src/lib/api/generated/schema-engine.ts` with `openapi-typescript`, and (b) the engine's Pydantic v2 models `services/schema-engine/src/schema_engine/model/canonical.py` from `canonical-schema.v1.json` with `datamodel-code-generator` (`--output-model-type pydantic_v2.BaseModel`, frozen); make `pnpm contracts:check` fail when either generated file differs from a fresh generation (Constitution III.4)
- [X] T011 [P] Add `openapi-fetch` to `apps/web/package.json` and create the thin wrapper `apps/web/src/lib/api/client.ts` that builds a client with base URL `""` (same origin, relative `/api/v1/...`) — no hand-written request types

### Engine: text and ordering helpers (research R6)

- [X] T012 [P] Write failing tests `services/schema-engine/tests/unit/test_text.py` for: `ascii_trim` (removes only space, `\t`, `\n`, `\r`; keeps U+FEFF, U+0085, U+001C–U+001F), `code_unit_key` (orders `"\U0001F600"` vs `"￿"` by UTF-16 code units, the opposite of Python's default), `utf8_len`, `lower` (= `str.lower()`, final sigma and `İ` cases)
- [X] T013 Implement `services/schema-engine/src/schema_engine/validation/text.py` to pass T012

### Engine: document parsing ([contracts/document-parsing.md](contracts/document-parsing.md))

- [X] T014 [P] Add new shared fixtures, each also opened by the editor. **As built** (the existing suites constrain the folders, see contracts/document-parsing.md#fixtures): `FX/reader/bom-prefixed.json` and `FX/reader/integral-float.json` (accepted; new `reader/` folder because `valid/` must re-serialize byte for byte), `FX/refused/nan-literal.json` (`INVALID_JSON`), `FX/invalid-structure/format-version-true.json` (`UNSUPPORTED_FORMAT_VERSION`) and `FX/invalid-structure/huge-number.json` (`SCHEMA_VIOLATION`; the schema rejects both, as that folder requires); the expected stage of every refused and invalid-structure file is in one manifest `FX/document-reasons.json` (not sidecars, because existing suites read every file in those folders), checked for completeness by `packages/contracts/tests/fixtures.contract.test.ts`
- [X] T015 [P] Write the editor-side test `apps/web/tests/contract/document-fixtures.test.ts` that opens every file in `FX/valid`, `FX/invalid-structure` and `FX/refused` with `parseModelFile` (`apps/web/src/domain/serialization/parse.ts`) and asserts accepted vs refused (and, for `refused/`, the stage implied by `reason`); fix the editor only if a new fixture reveals a real difference, recording it in research.md
- [X] T016 [P] Write failing tests `services/schema-engine/tests/parity/test_document_fixtures.py` that read the same three fixture folders directly from `packages/contracts` (no copies, FR-030) and assert accepted vs refused and the `reason` for each refused fixture; plus `tests/unit/test_document.py` for each stage in order: >10 485 760 bytes → `TOO_LARGE`; invalid UTF-8 → `INVALID_UTF8`; one leading BOM accepted; `NaN`/`Infinity`/`-Infinity` → `INVALID_JSON`; `__proto__`, `constructor`, `prototype` dropped at every depth before the schema check; lone surrogate in a key or value → `INVALID_UNICODE`; array or missing `formatVersion` → `NOT_A_MODEL`; `formatVersion` `true`, `2`, `"1"` → `UNSUPPORTED_FORMAT_VERSION`; schema failure → `SCHEMA_VIOLATION` with a JSON Pointer `path`; messages equal the editor's strings in [contracts/document-parsing.md](contracts/document-parsing.md)
- [X] T017 Implement `services/schema-engine/src/schema_engine/document/parse.py` (stages 1 – 7, `jsonschema` Draft 2020-12 against the shared `canonical-schema.v1.json`, then load into the generated Pydantic models) and `document/refusal.py` (the `DocumentRefusal` of data-model §2) to pass T016 **As built**: two more JavaScript differences found and handled — a pattern's final `$` (Python also matches before a final newline) and numbers parsed as doubles like `JSON.parse`; new fixtures `FX/invalid-structure/id-trailing-newline.json` and `layout-huge-integer.json` (contracts/document-parsing.md).

### Engine: naming and validation parity (FR-030 – FR-032)

- [X] T018 [P] Write failing tests `services/schema-engine/tests/parity/test_naming_fixtures.py` that load every `packages/contracts/fixtures/naming/*.json` and compare derived names exactly (SC-003)
- [X] T019 Implement `services/schema-engine/src/schema_engine/validation/naming.py` per `specs/001-visual-schema-editor/contracts/naming.md` (parts and labels, 63-byte truncation by whole code point, used set of lowercased explicit names, processing in ascending ID code-unit order, collision suffix `n`; `needs_quoting(name)` = fails `^[a-z_][a-z0-9_$]*$` or `lower(name)` in `packages/contracts/naming/postgresql-17-reserved-keywords.json`) to pass T018
- [X] T020 Add catalogue rule **SF-V006** and the **SF-V040** NUL extension to `specs/001-visual-schema-editor/contracts/validation-rules.md` exactly as research R14 states (SF-V006: error, any named element, "Name contains a character PostgreSQL does not accept (U+0000)"; SF-V004 not reported on a name with SF-V006; SF-V040 also when a string default contains U+0000), and add semantic fixtures `FX/semantic/nul-in-name.json` + `.expected.json` and `FX/semantic/nul-in-default.json` + `.expected.json` **As built**: fixtures named `FX/semantic/v006-nul-in-name.json` and `FX/semantic/v040-nul-in-default.json` (the folder's `vNNN-` convention).
- [X] T021 Implement SF-V006 and the SF-V040 change in the editor (`apps/web/src/domain/validation/rules/`), test-first in `apps/web/tests/unit/domain/` and confirmed by the existing `apps/web/tests/contract/semantic-fixtures.test.ts` on the T020 fixtures
- [X] T022 [P] Add semantic fixtures (with `.expected.json`, verified first by the editor's `semantic-fixtures.test.ts`): `FX/semantic/injection-names.json` (table, column, constraint and index names containing `"`, `;`, `--`, `/*`, spaces, uppercase, reserved words such as `order`, `user`, `select`; only SF-V004 warnings expected) and `FX/semantic/astral-names.json` (names with characters above U+FFFF, including near the 63-byte limit and in case-insensitive duplicate checks) **As built**: expected issues taken from the editor's engine and reviewed; the astral model is also added as naming fixture `packages/contracts/fixtures/naming/astral-truncation-and-case.json` (astral truncation and a `_pkey1` collision).
- [X] T023 Write failing tests `services/schema-engine/tests/parity/test_semantic_fixtures.py` (every `FX/semantic/*.json`: the `{code, targetId}` set equals `.expected.json`) and `test_valid_fixtures.py` (every `FX/valid/*.json` and `FX/perf/*`: no errors; issue set equals the editor's, which is empty for `valid/`) — reading `packages/contracts` directly
- [X] T024 Implement the rules in `services/schema-engine/src/schema_engine/validation/rules/` (`names.py` V001–V006, `tables.py` V010–V012 and V020–V022, `keys.py` V030–V033, `defaults.py` V040–V041 with the default grammar from the catalogue, `constraints.py` V050–V051, `foreign_keys.py` V060–V064, `integrity.py` V090–V091 with the skip rule) and `validation/engine.py` (returns `Issue` objects per data-model §3, sorted errors first, then `code`, then `targetId` by code units) until T023 passes with 0 mismatches **As built**: sorted in the editor's order (severity, then `tableId`, then `code`, then `targetId`; data-model §3 corrected); SF-V090 gating is now pinned by the shared fixture `FX/semantic/v090-gates-other-rules.json` (removing the gate broke no fixture before).
- [X] T025 Write unit tests `services/schema-engine/tests/unit/test_validation_rules.py` for each rule's boundaries not covered by fixtures (for example V003 at exactly 63 and 64 bytes, V022 scale = precision, V051 higher-ID reporting, V090 skip of other rules) and reach ≥ 80 % line coverage on `schema_engine.validation` and `schema_engine.document`

### Engine: application skeleton

- [X] T026 [P] Write failing tests `services/schema-engine/tests/security/test_identity.py`: the token file is created at start with 43 base64url characters, mode `0440`, written via temp file + rename; a second start writes a different value; comparison uses `hmac.compare_digest`; missing, malformed and wrong `Authorization` headers all get the same `401 UNAUTHENTICATED` body; the token never appears in captured logs
- [X] T027 Implement `services/schema-engine/src/schema_engine/identity.py` (write at startup with umask `0337` to `SF_IDENTITY_FILE`, default `/run/sf-identity/token`; constant-time check) and the FastAPI dependency `api/auth.py` that protects `/api/v1/*` only, to pass T026
- [X] T028 [P] Write failing tests `services/schema-engine/tests/unit/test_app_basics.py`: `/health/live` → `{"status":"ok","service":"schemaforge-schema-engine"}`; `/health/ready` → 200 after the token is written, 503 before; unknown path → 404 envelope `NOT_FOUND`; wrong method → 405 `METHOD_NOT_ALLOWED`; unexpected exception → 500 `INTERNAL_ERROR` with a generic message; every response carries `X-Request-ID` (valid incoming value kept, invalid or missing replaced by a UUID v4, pattern `^[A-Za-z0-9._-]{1,64}$`), and envelope `correlationId` equals it
- [X] T029 Implement `services/schema-engine/src/schema_engine/api/app.py` (FastAPI app factory, lifespan that writes the token, routers), `api/errors.py` (Pydantic v2 envelope models from the OpenAPI document, exception handlers), `api/correlation.py` (middleware), `api/health.py`, and `logging.py` (JSON lines with `time`, `level`, `msg`, `service`, `correlationId`, request fields per [contracts/api.md](contracts/api.md#logs-fr-054), `SF_LOG_LEVEL`) to pass T028
- [X] T030 [P] Write the test `services/schema-engine/tests/security/test_no_database_driver.py` that fails if `uv.lock` contains any PostgreSQL or generic database driver (`psycopg`, `psycopg2`, `asyncpg`, `pg8000`, `sqlalchemy`, `databases`) (FR-022, Constitution IV.3)

### Gateway: pass-through core

- [X] T031 [P] Write failing tests `services/api-gateway/tests/proxy.test.ts` with a stub engine (local HTTP server): `POST /api/v1/validate` and `/api/v1/generate-sql` forward the raw body bytes unchanged with `Authorization: Bearer <token from file>` and `X-Request-ID`; the engine's 200, 413 and 422 responses are returned byte for byte with the same status; invalid JSON is forwarded, not parsed (Constitution II.4); a non-JSON `Content-Type` → `415 UNSUPPORTED_MEDIA_TYPE`; bodies over 10 485 760 bytes → `413 DOCUMENT_TOO_LARGE` without contacting the engine; on an engine 401 the gateway re-reads the token file once and retries once
- [X] T032 Implement `services/api-gateway/src/server.ts` (Fastify app factory, `bodyLimit` 10 485 760, raw `application/json` body parser that keeps a Buffer), `src/engineProxy.ts` (undici `fetch` to `SF_ENGINE_URL`), `src/identity.ts` (reads `SF_IDENTITY_FILE`, re-read on 401), `src/correlation.ts`, `src/errors.ts` (envelope), `src/index.ts` (listen on `0.0.0.0:8081`) to pass T031
- [X] T033 [P] Write failing tests `services/api-gateway/tests/health.test.ts` and implement `src/health.ts`: `/health/live` → `{"status":"ok","service":"schemaforge-api-gateway"}`; `/health/ready` → 200 only when the identity file is readable and the engine's `/health/ready` answers 200 within 1 s, else 503 (FR-053)
- [X] T034 [P] Write failing test `services/api-gateway/tests/logging.test.ts` (JSON lines with `correlationId`, `method`, `path` without query, `status`, `durationMs`, `bodyBytes`; a unique marker string inside a forwarded model appears in no log line; no `Authorization` value logged) and configure pino in `src/server.ts` to pass it (FR-054)

### Editor: same-origin access

- [X] T035 Add `/api` → `http://127.0.0.1:${SF_GATEWAY_PORT ?? 8081}` to `server.proxy` and `preview.proxy` in `apps/web/vite.config.ts`, and add a unit test `apps/web/tests/unit/security/policy-unchanged.test.ts` asserting `apps/web/security/policy.json` still has `connect-src` = `['self']` and no `unsafe-inline`/`unsafe-eval` (FR-006)

**Checkpoint**: the engine parses and validates with 0 parity mismatches (SC-003 for the existing
fixtures), names match, identity works, the gateway forwards; editor client types generate
cleanly.

---

## Phase 3: User Story 1 — Generate, preview, copy and download SQL (Priority: P1) 🎯 MVP

**Goal**: A valid model produces a deterministic PostgreSQL 17 script the user can preview, copy
and download.

**Independent Test**: Open `FX/valid/junction-table.json` in the editor, choose Generate SQL, compare
the preview with `packages/contracts/fixtures/sql/v1/valid/junction-table.sql`, copy it, download
it, and compare the downloaded file with the preview byte for byte.

### Review follow-up (do first): session options in the script

- [X] T035a [US1] Make the generated script independent of the target server's string settings (spec FR-011, contracts/sql-generation.md §1–2). **Found in review**: the default grammar accepts `'\'';DROP TABLE customer;--'` (a valid single-quoted literal when backslashes are ordinary). Executed with `standard_conforming_strings = off`, the backslash escapes the quote, the string ends early and `DROP TABLE customer` runs. Do: **As built**: steps 1–3 done (all goldens carry the two `SET LOCAL` lines; fixture `FX/valid/default-with-backslash.json`, accepted by the editor; `pnpm sql:verify` applies it a second time with `standard_conforming_strings=off`, checked by a negative control). Step 4: recorded in plan.md, “Decisions recorded during implementation”.
  1. Emit `SET LOCAL standard_conforming_strings = on;` and `SET LOCAL client_encoding = 'UTF8';` directly after `BEGIN;` (update every golden file and the empty-model case).
  2. Add the valid fixture `FX/valid/default-with-backslash.json` (a `customer` table, plus a second table with a `text` column whose default is exactly that string), verified by the editor's fixture tests first, with its golden SQL.
  3. In the FR-060 CI job, apply that golden script to the disposable PostgreSQL 17 twice: normally, and in a session started with `PGOPTIONS='-c standard_conforming_strings=off'`. Both runs must create the table, the `customer` table must still exist afterwards, and the column default must read back as the literal text `\';DROP TABLE customer;--`.
  4. Note in ADR-0007's neighbour ADR for SQL generation (or the plan) that the script sets, rather than assumes, every session option its text depends on.

### Tests for User Story 1 (write first, see them fail)

- [X] T036 [P] [US1] Add the new valid fixtures (verified by the editor's fixture tests first): `FX/valid/cycle-two-tables.json`, `FX/valid/cycles-multiple.json` (two independent cycles plus a chain, several FKs between the same tables), `FX/valid/unique-index-cycle-target.json`, `FX/valid/defaults-canonical.json` (every default form with mixed case and padding: `  TRUE `, `NOW()`, `Current_Timestamp`, `GEN_RANDOM_UUID()`, `NULL`, `-0`, `1.50`, `2E-4`, `'it''s'`), `FX/valid/types-modifiers.json` (`char`/`varchar` with and without `length`, `numeric(p)`, `numeric(p,s)`, `decimal(p,s)`, every other data type)
- [X] T037 [P] [US1] Write failing unit tests `services/schema-engine/tests/unit/test_sql_quoting.py`: bare when matching `^[a-z_][a-z0-9_$]*$` and not reserved; quoted otherwise; embedded `"` doubled; names with `;`, `--`, `/*`, spaces, uppercase, non-ASCII, astral characters quoted as one identifier (SC-008)
- [X] T038 [P] [US1] Write failing unit tests `services/schema-engine/tests/unit/test_sql_ordering.py`: parent before child; tie-break by `(lower(name), name, id)` in code-unit order; self-reference and every FK inside a strongly connected component deferred to `ALTER TABLE` in ascending FK ID; FKs between components inline in ascending FK ID; indexes right after their table in ascending ID; empty model; table with no columns
- [X] T039 [P] [US1] Write failing unit tests `services/schema-engine/tests/unit/test_sql_render.py` for column definitions (`<name> <type>[ NOT NULL][ DEFAULT <default>][ GENERATED BY DEFAULT AS IDENTITY]`), type modifiers per the table in [contracts/sql-generation.md §5](contracts/sql-generation.md#5-column-definition-fr-013-fr-018-fr-019), default canonical spellings (literals as written after ASCII trim; `true`, `false`, `null`, `now()`, `current_timestamp`, `gen_random_uuid()` lowercase), FK actions emitted only when not `NO ACTION`, paired column order, header text, LF only, one final newline, no trailing spaces, four-space indentation, one blank line between statements
- [X] T040 [US1] Write the golden test `services/schema-engine/tests/golden/test_golden.py`: for every error-free fixture (`FX/valid/*`, warning-only `FX/semantic/*`, `FX/perf/*`) the output equals `packages/contracts/fixtures/sql/v1/<group>/<name>.sql` byte for byte; on mismatch write `<name>.sql.actual` next to the golden; fail listing every error-free fixture without a golden (FR-023)
- [X] T041 [P] [US1] Write the determinism test `services/schema-engine/tests/golden/test_determinism.py`: 100 generations of each valid fixture → 1 distinct output; shuffling `foreignKeys`, `uniqueConstraints` and `indexes` arrays (not tables or columns, whose order is meaningful) gives the same bytes (SC-002, Constitution V.3)

### Implementation for User Story 1

- [X] T042 [US1] Implement `services/schema-engine/src/schema_engine/sqlgen/quote.py` to pass T037 (reuse `needs_quoting` from `validation/naming.py`)
- [X] T043 [US1] Implement `services/schema-engine/src/schema_engine/sqlgen/plan.py` (Tarjan SCC, cyclic vs inline FKs, Kahn order with the tie-break key, `NameTable` from naming; data-model §6) to pass T038
- [X] T044 [US1] Implement `services/schema-engine/src/schema_engine/sqlgen/render.py` (header, `BEGIN;`/`COMMIT;`, `CREATE TABLE`, constraints, indexes, `ALTER TABLE`; [contracts/sql-generation.md](contracts/sql-generation.md)) and `sqlgen/generate.py` (entry point: model with 0 errors → script) to pass T039
- [X] T045 [US1] Generate the golden files into `packages/contracts/fixtures/sql/v1/{valid,semantic,perf}/` with a one-off script `services/schema-engine/scripts/write_goldens.py` (writes only missing files; refuses to overwrite unless `--update NAME` is given), review each file by hand against [contracts/sql-generation.md](contracts/sql-generation.md) (ordering, quoting, names, defaults), and make T040 and T041 pass
- [X] T046 [US1] Write failing contract tests `services/schema-engine/tests/contract/test_generate_sql.py` (with `openapi-core` against `packages/contracts/openapi/schema-engine.v1.yaml`): valid fixture → 200 `GenerationScript` with `sql` equal to its golden and `warnings: []`; warning-only fixture → 200 with every warning; requires the service token
- [X] T047 [US1] Implement `POST /api/v1/generate-sql` in `services/schema-engine/src/schema_engine/api/routes.py` (raw body → parse → validate → generate; Pydantic response models) to pass T046
- [X] T048 [P] [US1] Write `infra/sql/verify-goldens.mjs` and the root script `"sql:verify"` in `package.json`: start `postgres:17-alpine` (digest-pinned) with `docker run --rm` and no volume (or use `PGHOST` etc. when set, for CI), and for each golden create a fresh database, apply with `psql -v ON_ERROR_STOP=1 --single-transaction`, then fail if any `pg_constraint` name (`contype` in `p`, `u`, `f`) or `pg_indexes.indexname` doesn't appear as an explicit name in the script; for `semantic/injection-names` also assert that exactly the model's tables exist (SC-006, SC-008, SC-009) **As built**: psql runs inside the pinned container in every mode (no `PGHOST` mode); goldens are applied without `--single-transaction` because each script is already one transaction; every golden's tables are compared with its model, not only injection-names.
- [X] T049 [US1] Add the CI job `sql-golden` to `.github/workflows/ci.yml` with a `postgres:17-alpine` service container (digest-pinned, health-checked) running `pnpm sql:verify`; record the first green run in `specs/003-schema-engine/checklists/quickstart-run.md` **As built**: the job runs the same Docker-based command as locally instead of a service container (the runner's psql is an older major version). Local run recorded; the CI run is pending until the next push.
- [X] T050 [P] [US1] Write failing editor unit tests `apps/web/tests/unit/app/sqlExport.test.ts` for the request helper `apps/web/src/app/sqlExport/requestSql.ts`: sends the model serialized exactly as Save writes it (`apps/web/src/domain/serialization/serialize.ts`, unsaved changes included, FR-002), a fresh UUID `X-Request-ID`, maps 200 to `preview(sql, warnings)`; the file name helper returns `<model file name without extension>.sql` or `untitled.sql`
- [X] T051 [US1] Implement `apps/web/src/app/sqlExport/requestSql.ts` and `fileName.ts` with the generated client (`apps/web/src/lib/api/client.ts`) to pass T050
- [X] T052 [P] [US1] Write failing component tests `apps/web/tests/component/SqlExportDialog.test.tsx` for the Requesting and Preview states per [contracts/editor-sql-export.md](contracts/editor-sql-export.md): read-only monospace textarea labelled "Generated SQL" focused on open; Copy writes the exact text and announces "SQL copied" (failure: "Couldn't copy. Select the text and copy it manually."); Download creates a `Blob` of type `application/sql;charset=utf-8` with identical bytes (no BOM, no newline change); an empty model shows "This model has no tables." above the script; focus trap, Escape closes, focus returns to the invoking control
- [X] T053 [US1] Implement `apps/web/src/components/dialogs/SqlExportDialog.tsx` (design tokens only) to pass T052
- [X] T054 [US1] Register the `sql.generate` command (label "Generate SQL", palette group "Export", shortcut `Ctrl+Alt+G` / `Cmd+Alt+G`, always enabled) in a new `apps/web/src/app/registerSqlCommands.ts`, add it to the header after Save, wire it in `apps/web/src/app/registerAppCommands.ts` and `apps/web/src/app/shortcuts.ts`, and list it in the shortcuts dialog; unit-test the registration in `apps/web/tests/unit/app/registerSqlCommands.test.ts` **As built**: the palette has one “Commands” group (no “Export” group exists), so the command is listed there; the shortcuts dialog lists it automatically; `sql.generate` added to feature 001's `contracts/ui-commands.md`.
- [X] T055 [US1] Add `apps/web/playwright.services.config.ts` (project `services`, script `e2e:services` in `apps/web/package.json`) whose `webServer` list starts the engine (`uv --directory ../../services/schema-engine run uvicorn ...` with `SF_IDENTITY_FILE` in a temp folder), the gateway (`pnpm --filter api-gateway start` with matching `SF_IDENTITY_FILE` and `SF_ENGINE_URL`) and `vite preview`; run it in a new CI job `e2e-services` (needs `uv` and pnpm) **As built**: services-only tests carry the tag `@services`; the default and container configs skip it (`grepInvert`), the services config runs only it (Chromium, ports 8288/8281/4174).
- [X] T056 [US1] Write e2e test `apps/web/tests/e2e/sql-us1-generate.spec.ts` (runs under `e2e:services` and, from US5, `e2e:container`): open `FX/valid/junction-table.json`, Generate SQL via header, palette and shortcut; preview equals the golden; Copy (clipboard permission granted) equals it; Download file name and bytes equal it; an unsaved edit appears in the script; `cycle-two-tables` shows `ALTER TABLE` at the end; plus an axe scan of the open dialog in `apps/web/tests/e2e/a11y.spec.ts` **As built**: the clipboard check compares the exact string passed to `writeText`; the OS read-back is compared exactly except on Windows, whose clipboard stores CRLF.

**Checkpoint**: US1 works end to end with natively started services; goldens pass and apply to
PostgreSQL 17.

---

## Phase 4: User Story 2 — Errors block generation; warnings don't (Priority: P1)

**Goal**: Models with errors are refused with every issue, each linking to its element; warnings
accompany scripts.

**Independent Test**: Open a model with SF-V062 (FK type mismatch) and SF-V012 (no PK); Generate
SQL is refused listing the error; activating it selects the foreign key; fix it; the script appears
with the warning listed.

### Tests for User Story 2

- [X] T057 [P] [US2] Add fixture `FX/semantic/error-and-warning.json` + `.expected.json` (one SF-V062 on an FK, one SF-V012 on another table), verified by the editor's `semantic-fixtures.test.ts` first
- [X] T058 [P] [US2] Write failing contract tests `services/schema-engine/tests/contract/test_generate_refusal.py`: every fixture with ≥ 1 error → `422` `ModelInvalidError` (`code: MODEL_INVALID`, all issues errors and warnings, `summary` counts, `correlationId`), and no `sql` field anywhere in the body (SC-004); include `semantic/nul-in-name` and `semantic/nul-in-default`
- [X] T059 [P] [US2] Write failing editor tests in `apps/web/tests/unit/app/sqlExport.test.ts` (422 `MODEL_INVALID` → `refused(issues)`; 422 `DOCUMENT_REFUSED` → `refused(message)`) and in `apps/web/tests/component/SqlExportDialog.test.tsx` (Refused state: heading "SQL can't be generated: N errors", every issue as a button with code, message and element name, first issue focused; warnings listed under the script in Preview)

### Implementation for User Story 2

- [X] T060 [US2] Implement the refusal path in `services/schema-engine/src/schema_engine/api/routes.py` (errors → 422 `MODEL_INVALID` with sorted issues and summary) to pass T058
- [X] T061 [US2] Implement the refused and warnings views in `apps/web/src/components/dialogs/SqlExportDialog.tsx` and the 422 mapping in `apps/web/src/app/sqlExport/requestSql.ts`; activating an issue closes the dialog and calls the existing issue focus (`apps/web/src/app/focusIssue.ts`, feature 001 FR-071) to pass T059
- [X] T062 [US2] Write e2e test `apps/web/tests/e2e/sql-us2-refusal.spec.ts` (under `e2e:services`, later `e2e:container`): open `FX/semantic/error-and-warning.json`; refusal lists SF-V062; activating it selects and reveals the FK; fix the type; generate again; script shown with SF-V012 listed; the editor's issue count and the engine's verdict agree

**Checkpoint**: US1 and US2 together form the complete MVP for SQL export.

---

## Phase 5: User Story 3 — The editor keeps working when SQL export is unavailable (Priority: P2)

**Goal**: Gateway or engine problems show "SQL export is temporarily unavailable" with retry; the
model and editing are unaffected.

**Independent Test**: Stop the engine; Generate SQL shows the message within 10 s; edit and save
still work; start the engine; Try again shows the script.

### Tests for User Story 3

- [X] T063 [P] [US3] Write failing gateway tests `services/api-gateway/tests/limits.test.ts` with a stub engine: engine connection refused → `503 ENGINE_UNAVAILABLE`; engine 5xx → 503; engine 401 twice → 503; engine slower than `SF_ENGINE_TIMEOUT_MS` (default 5000; test with 200) → `504 ENGINE_TIMEOUT`; more than `SF_RATE_LIMIT_PER_MINUTE` (default 60; test with 3) requests per client address → `429 RATE_LIMITED` with `Retry-After`; every error body is the envelope with `correlationId` (FR-043)
- [X] T064 [P] [US3] Write failing editor tests in `apps/web/tests/unit/app/sqlExport.test.ts` and `apps/web/tests/component/SqlExportDialog.test.tsx`: network error, 8 s timeout (fake timers), 401, 413, 429, 5xx, 502 from the dev proxy, and a 200 body that doesn't match the contract → `unavailable`; the Unavailable state shows "SQL export is temporarily unavailable." and "Your model is unchanged. Editing and saving still work." with Try again focused; Try again re-requests; the model store and undo history are unchanged by every transition; an unexpected response is logged to the console with its correlation ID

### Implementation for User Story 3

- [X] T065 [US3] Implement timeouts, error mapping and `@fastify/rate-limit` in `services/api-gateway/src/engineProxy.ts` and `src/server.ts` to pass T063 **As built**: the rate limit applies to the API routes only (health checks are exempt); settings are read from `SF_ENGINE_TIMEOUT_MS` and `SF_RATE_LIMIT_PER_MINUTE`.
- [X] T066 [US3] Implement the unavailable mapping, the 8 s `AbortSignal.timeout`, response shape checks and the Unavailable view in `apps/web/src/app/sqlExport/requestSql.ts` and `apps/web/src/components/dialogs/SqlExportDialog.tsx` to pass T064
- [X] T067 [US3] Write e2e test `apps/web/tests/e2e/sql-us3-unavailable.spec.ts` for the existing preview-based e2e job (no gateway running → proxy 502): the message appears within 10 s (SC-005), adding a table and saving still work, the model is unchanged; and a variant under `e2e:services` that stops the engine process, checks the message, restarts it and succeeds with Try again without reloading **As built**: the services variant stops and restarts the engine through `tests/e2e/support/engineLauncher.mjs` (control endpoint on 127.0.0.1:8289); the restarted engine writes a new credential and Try again succeeds through the gateway's re-read. The services run uses one worker so no other test runs while the engine is down.

**Checkpoint**: US3 verified without any service and with a stopped engine.

---

## Phase 6: User Story 4 — The engine judges models exactly like the editor (Priority: P2)

**Goal**: Any client can call `/api/v1/validate` and get the editor's issues; documents are
refused by the editor's rules through the API.

**Independent Test**: The parity suite sends every shared fixture through the API and compares
with the expected outcomes the editor's tests use.

### Tests for User Story 4

- [X] T068 [P] [US4] Write failing contract tests `services/schema-engine/tests/contract/test_validate.py`: every `FX/valid` fixture → 200 `ValidationResult` with no issues; every `FX/semantic` fixture → 200 with the `{code, targetId}` set of its `.expected.json` and correct `summary`; every `FX/invalid-structure` and `FX/refused` fixture → `422 DOCUMENT_REFUSED` with the expected `reason` (and `path` for `SCHEMA_VIOLATION`) on both endpoints; 10 485 761 bytes → `413 DOCUMENT_TOO_LARGE` before parsing; a 10 MB document at the limit is accepted
- [X] T069 [P] [US4] Write failing gateway contract tests `services/api-gateway/tests/contract.test.ts`: every gateway response in T031, T033 and T063 validates against `packages/contracts/openapi/schema-engine.v1.yaml` (Constitution V.4)

### Implementation for User Story 4

- [X] T070 [US4] Implement `POST /api/v1/validate` and the `DOCUMENT_REFUSED` / `DOCUMENT_TOO_LARGE` mapping for both endpoints in `services/schema-engine/src/schema_engine/api/routes.py` and `api/errors.py` to pass T068 **As built**: the generate-sql document-refusal mapping existed since Phase 3; this task added `/validate` and the contract checks for both endpoints.
- [X] T071 [US4] Make the gateway's error bodies and headers conform where T069 fails, in `services/api-gateway/src/errors.ts` **As built**: no change needed: every gateway response already matched the contract (a deliberate extra envelope field fails 10 of 12 contract tests, so the check works).
- [X] T072 [US4] Add `services/schema-engine/tests/parity/test_api_parity.py` that runs the whole shared fixture set through the HTTP API (FastAPI test client with a token) and reports a per-fixture mismatch table; it must report 0 mismatches (SC-003) **As built**: 78 fixtures through the API, 0 mismatches.

**Checkpoint**: parity holds at the library and API level.

---

## Phase 7: User Story 5 — Engine and gateway run in the local stack (Priority: P3)

**Goal**: `docker compose up` starts web, gateway, engine and collector with feature 002's
hardening, health, logging and network rules; telemetry flows as one trace.

**Independent Test**: Start the stack; `verify-stack.mjs` passes; the gateway answers on
`127.0.0.1:8081`, the engine is unreachable from the host, `edge` and `telemetry`, has no outside
access, and rejects calls without a valid token.

### Tests for User Story 5 (stack checks first)

- [X] T073 [US5] Extend `infra/compose/verify-stack.mjs` with every check in [contracts/compose-stack.md](contracts/compose-stack.md#stack-checks-fr-057-verify-stackmjs) (published ports only `web` and `api-gateway` on `127.0.0.1`; hardening for four services; exact network membership; engine unreachable from host, `edge` and `telemetry` probes; 401 without or with a wrong token from an `internal` probe; old token 401 after `docker compose restart schema-engine` while the gateway still succeeds; no outside access from engine and collector with the `edge` positive control; collector `:13133` health 200; gateway readiness 503 with the engine stopped and 200 within 30 s of its restart) and run it to confirm the new checks fail against the current stack **As built**: confirmed failing on the feature 002 stack (no gateway), passing after T074 – T078 (quickstart-run.md).

### Implementation for User Story 5

- [X] T074 [P] [US5] Write `services/schema-engine/Dockerfile`: build stage with `uv sync --frozen --no-dev` into `/app/.venv`; runtime `python:3.13-alpine@sha256:…` with pip, setuptools and ensurepip removed (research R10), `PYTHONDONTWRITEBYTECODE=1`, user `10001:10001`, `/run/sf-identity` created `10001:10001` mode `0750`, the canonical schema and reserved-keyword list copied in, `EXPOSE 8000`, `CMD uvicorn schema_engine.api.app:create_app --factory --host 0.0.0.0 --port 8000`; add `services/schema-engine/.dockerignore` **As built**: builds with uv 0.13.7 (pinned image) and `--no-editable`; uv's `uv_cache.json` is removed for reproducible builds.
- [X] T075 [P] [US5] Write `services/api-gateway/Dockerfile`: build stage with corepack/pnpm `--frozen-lockfile` and `pnpm deploy --prod`; runtime `node:24-alpine@sha256:…` with npm, corepack and yarn removed (research R10), user `10001:10001`, `EXPOSE 8081`, `CMD ["node", "dist/index.js"]`; update the root `.dockerignore` if needed **As built**: `pnpm deploy --legacy --prod`; pnpm's `.modules.yaml` is removed for reproducible builds.
- [X] T076 [P] [US5] Write `infra/otel/collector.yaml`: receivers `otlp` (gRPC `0.0.0.0:4317`, HTTP `0.0.0.0:4318`) and `prometheus` (scrape `web:9180/metrics` every 15 s); processors `memory_limiter`, `batch`; exporter `debug`; extension `health_check` on `0.0.0.0:13133`; pipelines for traces and metrics **As built**: OTLP over HTTP only (4318): every sender uses HTTP, so the gRPC receiver was dropped (measured in T081). The configuration is baked into a derived image `infra/otel/Dockerfile`, because Compose file `configs:` are bind mounts outside Swarm, which the hardening rules forbid.
- [X] T077 [US5] Update `compose.yaml` per [contracts/compose-stack.md](contracts/compose-stack.md): add `api-gateway` (edge + internal, `127.0.0.1:${SF_GATEWAY_PORT:-8081}:8081`, identity volume read-only, `depends_on: schema-engine: service_healthy`), `schema-engine` (internal only, no ports, identity volume read-write), `otel-collector` (contrib image pinned by digest, internal + telemetry, `configs:` for `infra/otel/collector.yaml`, no ports); hardening block on all; health checks (`node -e` / `python -c` fetch of `/health/ready`, 5 s / 2 s / 3, start 10 s); the `telemetry` network (`internal: true`); the `service-identity` volume; `web` joins `telemetry` and `depends_on: api-gateway: service_started`; remove `internal-anchor` and update the network comments **As built**: shared `x-hardening` and `x-health-timing` blocks; the collector is built from `infra/otel/Dockerfile` (no `configs:`, see T076).
- [X] T078 [US5] Update `apps/web/deploy/Caddyfile`: `reverse_proxy /api/* api-gateway:8081` with `header_up X-Request-ID` set from the existing correlation ID; `tracing` directive; a second listener `:9180` serving only `metrics`; keep security headers, health and access-log filtering unchanged; extend `infra/compose/check-access-log.mjs` so `/api/*` lines also have no query string or headers **As built**: tracing is scoped to `/api/*`; the metrics listener `:9180` isn't published but is reachable from containers on `edge` and `telemetry` (Caddy can't bind to one Docker network), and exposes request counters only.
- [X] T079 [P] [US5] Add OpenTelemetry to the engine (`services/schema-engine/src/schema_engine/telemetry.py`: FastAPI instrumentation, OTLP/HTTP exporter from `OTEL_EXPORTER_OTLP_ENDPOINT`, service name `schemaforge-schema-engine`, `schemaforge.correlation_id` on server spans, no header or body attributes) with a unit test `tests/unit/test_telemetry.py` using an in-memory exporter (span present, attribute set, no body or token in any attribute; exporter failure doesn't fail the request)
- [X] T080 [P] [US5] Add OpenTelemetry to the gateway (`services/api-gateway/src/telemetry.ts`: Node SDK with HTTP, undici and Fastify instrumentation, W3C propagation to the engine, service name `schemaforge-api-gateway`, `schemaforge.correlation_id` attribute, headers other than `X-Request-ID` not recorded) with `tests/telemetry.test.ts` using an in-memory exporter **As built**: spans are created explicitly in Fastify hooks and around the engine call (W3C context propagated) instead of auto-instrumentation, which can't patch an ES-module app without loader hooks; packages `@opentelemetry/sdk-trace` 3.x and `sdk-metrics`.
- [X] T081 [US5] Bring up the stack (`docker compose up --build -d --wait`) and make `node infra/compose/verify-stack.mjs` pass; then check SC-010 by hand and record it in `specs/003-schema-engine/checklists/quickstart-run.md`: after one request with `X-Request-ID: qs-1`, `docker compose logs otel-collector` shows one trace with spans from web, gateway and engine and `schemaforge.correlation_id: qs-1`, with no model content or SQL; with the collector stopped the request still returns 200 **As built**: recorded in quickstart-run.md (one trace web → gateway → engine; collector down → requests still 200).
- [X] T082 [US5] Extend the CI `container` job in `.github/workflows/ci.yml` to hadolint, build, Trivy-scan (same HIGH/CRITICAL gate and `.trivyignore.yaml`) and reproducibility-check all three built images, scan the pinned collector image, start the full stack, run `verify-stack.mjs`, `e2e:container` (now including `sql-us1-generate`, `sql-us2-refusal` and the stack variant of `sql-us3-unavailable`) and the access-log check, and upload service logs as artifacts **As built**: the three new images are gated with the pinned Trivy image in one step; reproducibility covers web, api-gateway and schema-engine (the collector image adds one committed file to a pinned base and has no shell).
- [X] T083 [US5] Update `apps/web/playwright.container.config.ts` to include the `sql-us*` specs and read `SF_GATEWAY_PORT` like `SF_WEB_PORT` (shell, then `.env`, then default); run `pnpm --filter web e2e:container` locally and record the result in `specs/003-schema-engine/checklists/quickstart-run.md` **As built**: tests needing a missing gateway are tagged `@preview-only` and skipped here; US3 stops the engine with Compose (`tests/e2e/support/engineControl.ts`); one worker. `SF_GATEWAY_PORT` isn't needed by the tests (they go through the web origin); verify-stack reads it.

**Checkpoint**: all five stories run in the Compose stack; Article VII applies to web, gateway and
engine.

---

## Phase 8: Polish and cross-cutting concerns

- [X] T084 [P] Add the SC-001 timing to the engine tests (`services/schema-engine/tests/golden/test_perf.py`: perf fixture generation ≤ 300 ms server time, median of 5) and to the editor perf suite (`apps/web/tests/perf/sql-export.perf.spec.ts`: 100-table preview ≤ 1 s p95 and fixtures ≤ 300 ms against the stack; local only, not in CI); run both and record the numbers in `specs/003-schema-engine/checklists/quickstart-run.md` **As built**: first measurement missed SC-001 (p95 1 370 ms); diagnosed to the pure-Python JSON Schema check and fixed with `jsonschema-rs` for the valid/invalid answer (research R15); after: p95 163 ms (100 tables), 24 ms (fixtures). The browser spec times inside the page (Playwright's retry back-off had quantized the first numbers) with clicks one second apart; it runs only with `SF_SQL_PERF_BASE_URL`.
- [X] T085 [P] Complete `services/schema-engine/README.md` and `services/api-gateway/README.md` (all environment variables, run, test, health, logs; no migrations), add `SF_GATEWAY_PORT`, `SF_RATE_LIMIT_PER_MINUTE`, `SF_ENGINE_TIMEOUT_MS`, `SF_LOG_LEVEL` with defaults to `.env.example` (append; don't rewrite existing lines), and update the root `README.md` architecture and quick start
- [X] T086 [P] Write the negative-test summary `services/schema-engine/tests/security/test_injection.py` (every `FX/semantic/injection-names` name appears in the script only as one quoted identifier; no statement terminator outside quotes) and confirm T026, T030, T031, T034, T063 and T073 cover identity, oversize, timeouts, rate limits, isolation and log redaction (Constitution V.6) **As built**: a small SQL scanner checks the injection golden; with quote doubling removed the test fails. Coverage of the other negative cases: T026 (identity), T030 (no driver), T031 (oversize, 415), T034 (log redaction), T063 (timeouts, rate limits), T073 (isolation, previous credential).
- [X] T087 Run the full [quickstart.md](quickstart.md) (§1 – §9) on the reference laptop and record every result in `specs/003-schema-engine/checklists/quickstart-run.md` **As built**: recorded in quickstart-run.md (§1 – §9).
- [X] T088 Write `specs/003-schema-engine/checklists/definition-of-done.md` covering Constitution X.1 – X.7 with links to evidence (CI runs, quickstart-run results, ADRs)
- [X] T089 Add measured results to ADR-0007, ADR-0008 and ADR-0009 and ask the project owner to accept them (Status: Accepted only after approval) **As built**: measured results added to all three ADRs; status stays Proposed until the project owner accepts.

---

## Dependencies and execution order

### Phase dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: after Setup; blocks every story.
- **US1 (Phase 3)**: after Foundational.
- **US2 (Phase 4)**: after US1 (reuses the generate endpoint, dialog and e2e harness).
- **US3 (Phase 5)**: after Foundational for the gateway part (T063, T065) and after T053 for the dialog part (T064, T066); can run alongside US2.
- **US4 (Phase 6)**: after Foundational; independent of US1 – US3 except T069, which needs T063.
- **US5 (Phase 7)**: after US1 – US4 (packages what they built; runs their e2e tests in the stack).
- **Polish (Phase 8)**: after US5.

### Within each phase

Tests first (fail), then implementation, then the checkpoint. Shared fixtures are added and
checked by the editor's tests before the engine uses them, so the editor stays the reference.

### Key task dependencies

- T010 → T011, T017 (generated client and models)
- T013 → T017, T019, T024 (text helpers)
- T019 → T024, T042, T043 (naming)
- T020 → T021, T024 (SF-V006)
- T027, T029 → T047, T060, T070 (engine app and auth)
- T032 → T033, T034, T065 (gateway core)
- T042 – T044 → T045 → T040/T041 pass → T048 → T049
- T053 → T061, T066; T055 → T056, T062, T067
- T074 – T080 → T081 → T082, T083

## Parallel opportunities

- **Setup**: T002, T003, T004, T006, T007, T008 in parallel after T001.
- **Foundational**: T011, T012, T014, T015, T016, T018, T022, T026, T028, T030, T031 touch different files; engine helpers (T012 – T013) and the gateway core (T031 – T034) can proceed side by side.
- **US1**: T036 – T039 and T041 in parallel; T048 and T050 – T052 in parallel with the engine implementation.
- **US2/US3/US4**: T057 – T059, T063 – T064 and T068 are independent test tasks; US3's gateway work and US4 can run alongside US2.
- **US5**: T074, T075, T076, T079, T080 in parallel; then T077, T078, T081 in order.

### Parallel example: User Story 1

```text
T037 test_sql_quoting.py      T038 test_sql_ordering.py      T039 test_sql_render.py
T041 test_determinism.py      T048 infra/sql/verify-goldens.mjs
T050 sqlExport.test.ts        T052 SqlExportDialog.test.tsx
```

## Implementation strategy

### MVP first (US1 + US2)

1. Phase 1 Setup → Phase 2 Foundational (parity proven for existing fixtures).
2. Phase 3 US1 → **validate**: goldens pass, apply to PostgreSQL 17, e2e with natively started services.
3. Phase 4 US2 → **validate**: refusal and warnings end to end. This is the shippable MVP of SQL export.

### Incremental delivery

4. US3 (resilience) and US4 (public validate endpoint and API parity).
5. US5 packages everything into the Compose stack with telemetry; the required CI `container` job covers all of it.
6. Polish: performance evidence, docs, Definition of Done, ADR acceptance.

### Stop points

Each phase ends at a checkpoint; implement phase by phase (`/speckit-implement Phase N only`),
commit only when asked.
