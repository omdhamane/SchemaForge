# Quickstart: Schema Engine and PostgreSQL SQL Export

Run guide that proves the feature works end to end. Commands run from the repository root.
Details live in the contracts; this page only says what to run and what to expect.

## Prerequisites

- Everything from feature 002's quickstart (Docker Desktop with Compose v2, Node 24, pnpm 10).
- Python 3.13 and `uv` (only to run the engine's tests outside Docker).
- No `.env` file and no secret are needed. Optional settings: `.env.example`.

## 1. Unit, parity and golden tests (no Docker)

```bash
pnpm install --frozen-lockfile
```

```bash
uv --directory services/schema-engine sync --frozen
```

```bash
uv --directory services/schema-engine run pytest
```

Expect: all tests pass; coverage ≥ 80 % on the domain package. This includes parity (every shared
fixture: same `{code, targetId}` set and derived names as the editor, SC-003), document refusal
stages ([contracts/document-parsing.md](contracts/document-parsing.md)), golden SQL byte equality
and the 100-run determinism test (SC-002).

```bash
pnpm test
```

```bash
pnpm contracts:check
```

Expect: editor, gateway and contracts tests pass; the generated TypeScript client and Pydantic
models match the OpenAPI document and canonical schema (no drift, III.4).

## 2. Golden SQL on a disposable PostgreSQL 17 (FR-060)

```bash
pnpm sql:verify
```

Expect: a throwaway `postgres:17-alpine` container starts, every golden in
`packages/contracts/fixtures/sql/v1/` applies with `ON_ERROR_STOP`, the name check finds no
database-invented constraint or index names, and the container is removed (SC-006, SC-009).

## 3. Start the full stack

```bash
docker compose up --build -d --wait
```

Expect: `docker compose ps` shows `web`, `api-gateway` and `schema-engine` healthy and
`otel-collector` running. Only `127.0.0.1:8080` (editor) and `127.0.0.1:8081` (API) are published.

## 4. API smoke test

```bash
curl -s -X POST -H "Content-Type: application/json" -H "X-Request-ID: qs-1" --data-binary @packages/contracts/fixtures/canonical-schema/v1/valid/minimal.json http://127.0.0.1:8081/api/v1/generate-sql
```

Expect: `200`, a JSON body whose `sql` equals `packages/contracts/fixtures/sql/v1/valid/minimal.sql`,
and response header `X-Request-ID: qs-1`. A semantic fixture with errors gives `422` with
`code: "MODEL_INVALID"` and every issue; an 11 MB body gives `413`
([contracts/api.md](contracts/api.md)).

## 5. Editor journeys (US-1 – US-3)

```bash
pnpm --filter web e2e:container
```

Expect: all e2e and accessibility tests pass against the stack, including generate, preview,
copy, download (`<name>.sql`, byte-identical), refusal with issue activation, and warnings shown
with the script.

Manual check of US-3 (engine unavailable):

```bash
docker compose stop schema-engine
```

In the editor at `http://127.0.0.1:8080`, choose **Generate SQL**. Expect "SQL export is
temporarily unavailable" within 10 s, editing and saving still work (SC-005). Then:

```bash
docker compose start schema-engine
```

Choose **Try again**: the preview appears.

## 6. Stack checks (FR-057, SC-007)

```bash
node infra/compose/verify-stack.mjs
```

Expect: all checks pass, including engine unreachable from the host, `edge` and `telemetry`;
engine refuses calls without or with an old service token; no outside access from the engine or
collector; gateway readiness follows the engine ([contracts/compose-stack.md](contracts/compose-stack.md#stack-checks-fr-057-verify-stackmjs)).

## 7. Telemetry (SC-010)

```bash
docker compose logs otel-collector
```

After step 4, expect one trace containing spans from `schemaforge-web`, `schemaforge-api-gateway`
and `schemaforge-schema-engine`, with `schemaforge.correlation_id: qs-1`, and no model content or
SQL in the output. Then:

```bash
docker compose stop otel-collector
```

Repeat step 4: still `200`. Restart the collector afterwards with `docker compose start
otel-collector`.

## 8. Performance (SC-001, local only)

```bash
pnpm --filter web perf
```

Expect: generating SQL for the 100-table / 1,000-column perf fixture shows the preview within
1 s (p95) and fixtures within 300 ms; results recorded in
`specs/003-schema-engine/checklists/quickstart-run.md`.

## 9. Stop

```bash
docker compose down
```

The `service-identity` volume holds only the current token and is safe to remove with
`docker compose down -v`; a new token is written on the next start.
