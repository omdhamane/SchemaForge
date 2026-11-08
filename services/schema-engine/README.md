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

All optional. The local stack (`compose.yaml`) sets them; nothing is secret.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SF_IDENTITY_FILE` | `/run/sf-identity/token` | Where the engine writes its per-start service credential (research R8) |
| `SF_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | unset (no export) | OpenTelemetry collector endpoint (completed in US5) |
| `OTEL_SERVICE_NAME` | `schemaforge-schema-engine` | Service name in telemetry |

The table is completed as the remaining phases add settings
(`specs/003-schema-engine/contracts/compose-stack.md`). The engine has no database and therefore
no migrations.
