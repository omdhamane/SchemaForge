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
