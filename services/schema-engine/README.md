# Schema engine

Validates SchemaForge canonical models with the shared rule catalogue and generates PostgreSQL 17
DDL (feature 003, `specs/003-schema-engine/`). It is reached only through the API gateway, on the
`internal` network, and accepts only calls that carry the gateway's service credential.

It **never executes SQL** and has no database driver (Constitution IV.3).

## Layout

| Path | Contents |
| --- | --- |
| `src/schema_engine/document/` | Request parsing with the editor's rules (`contracts/document-parsing.md`) |
| `src/schema_engine/validation/` | Shared rule catalogue, naming derivation, text helpers |
| `src/schema_engine/sqlgen/` | DDL generation (`contracts/sql-generation.md`) |
| `src/schema_engine/api/` | FastAPI app, routes, error envelope, health, correlation IDs |
| `src/schema_engine/model/` | Pydantic models generated from `canonical-schema.v1.json` (do not edit) |
| `tests/parity/` | Reads the shared fixtures in `packages/contracts` directly |

## Run and test

Requires Python 3.13 and [uv](https://docs.astral.sh/uv/). From this directory:

```bash
uv sync --frozen
```

```bash
uv run pytest --cov=schema_engine --cov-fail-under=80
```

```bash
uv run ruff format --check . && uv run ruff check . && uv run mypy
```

## Environment variables

All optional; the local stack (`compose.yaml`) sets them. Nothing is secret.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SF_IDENTITY_FILE` | `/run/sf-identity/token` | Where the engine writes its per-start service credential (ADR-0007) |
| `SF_CONTRACTS_DIR` | the repository's `packages/contracts` (image: `/app/contracts`) | Shared contract files: canonical schema, reserved keywords |
| `SF_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | unset: no export | OpenTelemetry collector, OTLP/HTTP (stack: `http://otel-collector:4318`) |
| `OTEL_SERVICE_NAME` | `schemaforge-schema-engine` | Service name in traces and metrics |

## Endpoints

| Path | Credential | Purpose |
| --- | --- | --- |
| `POST /api/v1/validate` | required | Issues for a model document (contract: `packages/contracts/openapi/schema-engine.v1.yaml`) |
| `POST /api/v1/generate-sql` | required | PostgreSQL 17 script, or 422 with every issue |
| `POST /api/v1/import-sql` | required | Features 007, 012. A PostgreSQL or SQL Server script (`text/plain`, ≤ 1 MiB, ≤ 10,000 statements, ≤ 3 s of parse time) → `{ document, summary, report, dialect }`. The script is read as text, never executed; what isn't imported is listed with its line (`SF-I001` – `SF-I015`, `specs/007-sql-import/contracts/supported-subset.md`). `?dialect=auto` (default) reads a script with SQL Server signals with the SQL Server rules (`sqlimport/tsql.py`, `specs/012-tsql-import/spec.md`), `postgresql` lists such a script as skipped (`SF-I015`), `sqlserver` always uses the SQL Server rules; `dialect` in the response says which rules were used. 413 `REQUEST_TOO_LARGE`, 415, 422 `SQL_REFUSED`, 504 `IMPORT_TIMEOUT`. Logs carry counts, size, duration and outcome only. |
| `GET /health/live` | no | The process is up |
| `GET /health/ready` | no | This start's credential has been written |

## Logs and telemetry

One JSON object per line on stdout: `time`, `level`, `msg`, `service`, `correlationId`, and for
requests `method`, `path` (no query string), `status`, `durationMs`, `bodyBytes`. Bodies, model
contents, SQL and the credential are never logged or put in spans. Each request is a server span
joined to the gateway's trace and tagged `schemaforge.correlation_id`.

## Container image

`services/schema-engine/Dockerfile` (build context: the repository root): uv installs the locked
dependencies into a virtual environment; the runtime image has no pip, runs as uid 10001 and
publishes no port in the stack. The engine has no database and therefore no migrations.

## Table data (feature 010)

Models may carry rows (`data`, canonical schema v1). Validation adds the data checks `SF-V100` –
`SF-V108` (`validation/rules/data.py`, value grammar and equality in `validation/values.py`), and
Generate SQL appends one INSERT per row in dependency order (`sqlgen/data.py`): values as string
literals with `'` doubled, `-- Row <row ID>` comments, never user text as SQL (ADR-0016). Golden
data scripts: `fixtures/sql/v1/valid/data-basic.sql`; scripts PostgreSQL must reject with a given
SQLSTATE: `fixtures/sql/data-violations/v1` (applied in CI by `infra/sql/verify-goldens.mjs`).
