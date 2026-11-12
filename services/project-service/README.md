# Project service

Server-saved projects and their revisions (feature 004, `specs/004-identity-projects/`). It is an
ASP.NET Core 10 service with its own PostgreSQL 17 database (`project-db`). It is reached only
through the API gateway, on the `internal` network. Every request must carry the gateway's service
credential **and** a valid user access token; the project owner is always the token's subject, and
another user's project is answered exactly like an unknown one (FR-040).

## Layout

The layers follow Constitution VI.2; dependencies point inward only, and an architecture test
checks this.

| Project | Contents |
| --- | --- |
| `src/ProjectService.Domain` | Project, revision, name and revision rules, owner ID |
| `src/ProjectService.Application` | Use cases and the owner-scoped repository port |
| `src/ProjectService.Infrastructure` | EF Core persistence and migrations, document checks, JWKS file reader |
| `src/ProjectService.Api` | HTTP endpoints, service-credential and token checks, error envelope, health, logging, telemetry, `--migrate` and `--probe` modes |
| `tests/ProjectService.UnitTests` | Domain, application and infrastructure unit tests; architecture test |
| `tests/ProjectService.IntegrationTests` | Endpoints against a real PostgreSQL (Testcontainers, the stack's own `infra/postgres` image) |
| `tests/ProjectService.ContractTests` | Responses checked against `packages/contracts/openapi/projects.v1.yaml` |
| `tests/ProjectService.ParityTests` | Document checks against the shared fixtures in `packages/contracts/fixtures` |

## Run and test

Requires the .NET SDK 10 (see `global.json`). Integration and contract tests need Docker. Run
from this directory:

```bash
dotnet test --solution ProjectService.slnx
```

```bash
dotnet format ProjectService.slnx --verify-no-changes
```

From the repository root, `tools\verify.cmd` runs these plus the coverage floor.

## Migrations

As for the identity service: the one-shot `project-migrate` container runs this image with
`--migrate` as `projects_owner`. The service connects as `projects_app`, which can't change or
delete revisions (SC-009) and has no DDL rights.

```bash
dotnet ef migrations add <Name> --project src/ProjectService.Infrastructure --startup-project src/ProjectService.Api
```

## Environment variables

| Variable | Default (Compose) | Meaning |
| --- | --- | --- |
| `SF_DB_HOST` | `project-db` | Database host |
| `SF_DB_NAME` | `projects` | Database name |
| `SF_DB_USER` | `projects_app` (migrator: `projects_owner`) | Login role |
| `SF_DB_PASSWORD_FILE` | `/run/sf-db/password` | Generated password (research R3) |
| `SF_SERVICE_TOKEN_FILE` | `/run/sf-service/token` | Per-start service credential the gateway must send |
| `SF_JWKS_FILE` | `/run/sf-keys/jwks.json` | identity-service's public key (read-only) |
| `SF_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://otel-collector:4318` | OTLP/HTTP collector; unset: no export |
| `OTEL_SERVICE_NAME` | `schemaforge-project-service` | Service name in traces and metrics |
| `PORT` | `8080` | HTTP port inside the container |

## Endpoints

The project operations of `projects.v1.yaml` arrive in feature 004's Phase 5 and later. Until then
the service answers every `/api/v1/projects` path with 404 after the credential and token checks.

| Path | Credential | Purpose |
| --- | --- | --- |
| `GET /health/live` | none | The process is up |
| `GET /health/ready` | none | Database reachable |
