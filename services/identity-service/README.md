# Identity service

Local accounts, sessions and sign-in throttling for SchemaForge, plus the 15-minute access tokens
(feature 004, `specs/004-identity-projects/`). It is an ASP.NET Core 10 service with its own
PostgreSQL 17 database (`identity-db`). It is reached only through the API gateway, on the
`internal` network, and accepts only calls that carry the gateway's service credential.

## Layout

The layers follow Constitution VI.2; dependencies point inward only, and an architecture test
checks this.

| Project | Contents |
| --- | --- |
| `src/IdentityService.Domain` | Email, password policy, throttle rules, session |
| `src/IdentityService.Application` | Use cases (sign-up, sign-in, refresh, sign-out, current user) and their ports |
| `src/IdentityService.Infrastructure` | EF Core persistence and migrations, PBKDF2 hasher, ES256 token issuer, JWKS writer, common-password list |
| `src/IdentityService.Api` | HTTP endpoints, service-credential check, error envelope, health, logging, telemetry, `--migrate` and `--probe` modes |
| `tests/IdentityService.UnitTests` | Domain, application and infrastructure unit tests; architecture test |
| `tests/IdentityService.IntegrationTests` | Endpoints against a real PostgreSQL (Testcontainers, the stack's own `infra/postgres` image) |
| `tests/IdentityService.ContractTests` | Responses checked against `packages/contracts/openapi/identity.v1.yaml` |

## Run and test

Requires the .NET SDK 10 (see `global.json`). Integration and contract tests need Docker. Run
from this directory, so `global.json` selects the Microsoft.Testing.Platform runner:

```bash
dotnet test --solution IdentityService.slnx
```

```bash
dotnet format IdentityService.slnx --verify-no-changes
```

Coverage floor (80 % of lines in Domain and Application, Constitution V.2):

```bash
dotnet test --project tests/IdentityService.UnitTests --coverlet --coverlet-include "[IdentityService.Domain]*" --coverlet-include "[IdentityService.Application]*" --coverlet-threshold 80
```

From the repository root, `tools\verify.cmd` runs all of these.

## Migrations

The service never changes its own schema. The one-shot `identity-migrate` container runs the same
image with `--migrate`, connected as the owner role, and exits. The long-running service connects
as `identity_app`, which has no DDL rights (research R2).

To add a migration:

```bash
dotnet ef migrations add <Name> --project src/IdentityService.Infrastructure --startup-project src/IdentityService.Api
```

## Environment variables

All are set by `compose.yaml`; none is a secret. The database password is read from a file that
the database container generates on its first start (research R3).

| Variable | Default (Compose) | Meaning |
| --- | --- | --- |
| `SF_DB_HOST` | `identity-db` | Database host |
| `SF_DB_NAME` | `identity` | Database name |
| `SF_DB_USER` | `identity_app` (migrator: `identity_owner`) | Login role |
| `SF_DB_PASSWORD_FILE` | `/run/sf-db/password` | Generated password (read-only mount of one subpath) |
| `SF_SERVICE_TOKEN_FILE` | `/run/sf-service/token` | Per-start service credential the gateway must send (research R9) |
| `SF_JWKS_FILE` | `/run/sf-keys/jwks.json` | Where the per-start public signing key is published (research R4) |
| `SF_SIGN_UP_LIMIT_PER_HOUR` | `5` | Sign-ups per client per hour (FR-004; raised only by automated test runs) |
| `SF_SIGN_IN_CLIENT_FAILURE_LIMIT` | `20` | Failed sign-ins per client per 15 minutes (FR-004; same) |
| `SF_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://otel-collector:4318` | OTLP/HTTP collector; unset: no export |
| `OTEL_SERVICE_NAME` | `schemaforge-identity-service` | Service name in traces and metrics |
| `PORT` | `8080` | HTTP port inside the container |

## Endpoints

| Path | Credential | Purpose |
| --- | --- | --- |
| `POST /api/v1/auth/sign-up`, `sign-in`, `refresh`, `sign-out` | service | Accounts and sessions (`identity.v1.yaml`) |
| `GET /api/v1/auth/me` | service + access token | The signed-in user |
| `GET /health/live` | none | The process is up |
| `GET /health/ready` | none | Database reachable, JWKS written; reports the effective per-client limits |
