# Contract: Local Compose stack for MVP 2 (FR-043, FR-050 – FR-052; research R2 – R4, R9, R15, R17)

This extends [003 compose-stack.md](../../003-schema-engine/contracts/compose-stack.md). The start
and stop commands are unchanged: `docker compose up --build -d --wait` and
`docker compose down`. No `.env` file is needed; the user's own `.env` is never read by the checks
or changed.

## 1. Services

| Service | Image | Networks | Ports | Volumes (mode) | Health |
|---|---|---|---|---|---|
| web | schemaforge/web:local | edge, telemetry | 127.0.0.1:`SF_WEB_PORT` | — | unchanged |
| api-gateway | schemaforge/api-gateway:local | edge, internal | 127.0.0.1:`SF_GATEWAY_PORT` | service-identity (ro), identity-service-credential (ro), project-service-credential (ro), identity-public-keys (ro) | unchanged |
| schema-engine | unchanged | internal | — | service-identity (rw) | unchanged |
| otel-collector | unchanged | internal, telemetry | — | — | unchanged |
| **identity-db** | schemaforge/postgres:local | identity-data | — | identity-db-data (rw), identity-db-credentials (rw) | `pg_isready -h 127.0.0.1` |
| **identity-migrate** | schemaforge/identity-service:local, `--migrate` | identity-data | — | identity-db-credentials subpath `owner` (ro) | one-shot, exit 0 |
| **identity-service** | schemaforge/identity-service:local | identity-data, internal | — | identity-db-credentials subpath `app` (ro), identity-service-credential (rw), identity-public-keys (rw) | `--probe ready` |
| **project-db** | schemaforge/postgres:local | project-data | — | project-db-data (rw), project-db-credentials (rw) | `pg_isready -h 127.0.0.1` |
| **project-migrate** | schemaforge/project-service:local, `--migrate` | project-data | — | project-db-credentials subpath `owner` (ro) | one-shot, exit 0 |
| **project-service** | schemaforge/project-service:local | project-data, internal | — | project-db-credentials subpath `app` (ro), project-service-credential (rw), identity-public-keys (ro) | `--probe ready` |

### Start order

1. `*-db` healthy
2. `*-migrate` completed successfully
3. `identity-service` healthy. It reports ready only after writing the JWKS file.
4. `project-service` healthy. It also depends on `identity-service` being healthy, so the public
   key exists before it verifies any token (research R4).
5. api-gateway, which depends on schema-engine, identity-service and project-service being
   healthy
6. web (started)

### Hardening

Every new container uses the `x-hardening` anchor:

- non-root (services `10001:10001`, databases `70:70`);
- `read_only`, `cap_drop: [ALL]`, `no-new-privileges`, tmpfs `/tmp`;
- databases also get tmpfs `/var/run/postgresql`.

No host directories are mounted and there is no Docker socket.

### Networks

| Network | Internal | Members |
|---|---|---|
| edge | no | web, api-gateway |
| internal | yes | api-gateway, schema-engine, identity-service, project-service, otel-collector |
| telemetry | yes | web, otel-collector |
| sandbox | yes | (anchor only) |
| **identity-data** | yes | identity-db, identity-migrate, identity-service |
| **project-data** | yes | project-db, project-migrate, project-service |

Network rules of 002/003 still hold. A fifth rule is added: a database network contains only its
database, its migrator and its owning service.

## 2. Environment (documented in each service README, VII.4)

### identity-service

| Variable | Default (Compose) | Meaning |
|---|---|---|
| `SF_DB_HOST` / `SF_DB_NAME` / `SF_DB_USER` | identity-db / identity / identity_app (the migrator uses identity_owner) | connection |
| `SF_DB_PASSWORD_FILE` | /run/sf-db/password | generated password (R3) |
| `SF_SERVICE_TOKEN_FILE` | /run/sf-service/token | written at start (R9) |
| `SF_JWKS_FILE` | /run/sf-keys/jwks.json | written at start (R4) |
| `SF_SIGN_UP_LIMIT_PER_HOUR` | `${SF_SIGN_UP_LIMIT_PER_HOUR:-5}` | sign-ups per client per hour (FR-004; raised only by automated test runs, research R7) |
| `SF_SIGN_IN_CLIENT_FAILURE_LIMIT` | `${SF_SIGN_IN_CLIENT_FAILURE_LIMIT:-20}` | failed sign-ins per client per 15 min (FR-004; same) |

identity-service's `/health/ready` (internal network only) reports the two effective limits:
`{"status":"ready","limits":{"signUpPerHour":5,"signInClientFailures":20}}`. Nothing else from the
configuration appears there. Invalid values (zero, negative, non-numeric) stop the service at
start.
| `SF_LOG_LEVEL`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_SERVICE_NAME` | info, http://otel-collector:4318, schemaforge-identity-service | as the other services |

### project-service

The same variables, with these differences:

- `SF_DB_*` use project-db, projects and projects_app;
- `SF_JWKS_FILE` is read-only;
- `OTEL_SERVICE_NAME` is schemaforge-project-service.

### api-gateway (new)

- `SF_IDENTITY_URL` (http://identity-service:8080)
- `SF_PROJECT_URL` (http://project-service:8080)
- `SF_IDENTITY_TOKEN_FILE`, `SF_PROJECT_TOKEN_FILE`
- `SF_JWKS_FILE`
- `SF_AUTH_RATE_LIMIT_PER_MINUTE` (30)
- `SF_PROJECT_RATE_LIMIT_PER_MINUTE` (600)
- `SF_UPSTREAM_TIMEOUT_MS` (5000)

None of these is a secret, so `.env.example` lists only the optional rate limits and timeouts.

## 3. Stack checks (added to `infra/compose/verify-stack.mjs`)

1. Every new container is running as its documented user, with a read-only root filesystem, no
   capabilities and `no-new-privileges`. The migrators have exited with 0.
2. Only web and api-gateway publish ports, both on 127.0.0.1.
3. **Reachability**:
   - the gateway can't open a TCP connection to `identity-db:5432` or `project-db:5432`;
   - identity-service can't reach `project-db`;
   - project-service can't reach `identity-db`;
   - schema-engine can't reach either database.
4. From the gateway container, a request to identity-service or project-service without
   `X-SF-Service-Token` gets 401. With the token but without a user token, project-service gets
   401.
5. Connected as `projects_app`, `UPDATE revisions` and `DELETE FROM revisions` fail with
   `permission denied`, and so does `CREATE TABLE`.
6. The credentials and JWKS volumes contain no file readable by other users (mode 0400 / 0444 for
   the public key).
7. `git ls-files` contains no database password, token or private key, and no `.env`.
8. Health: `/health/live` and `/health/ready` of both services answer from inside the network.
   Logs are JSON with `correlationId`, and traces from both services reach the collector.
9. With `--limits` (run by `tools/verify.cmd full` and CI after restarting identity-service
   without the test variables, T007): identity-service's `/health/ready` reports
   `signUpPerHour` 5 and `signInClientFailures` 20.

## 4. Cross-user isolation suite (`infra/compose/verify-isolation.mjs`, US5, SC-002)

1. Sign up two fresh accounts, A and B (random emails).
2. A creates a project, saves two revisions and archives nothing.
3. B then calls every projects operation with A's project ID and revision numbers: get, patch
   name, patch archived, duplicate, list revisions, get document, save, restore.
4. B also calls the same operations with a random UUID and with a malformed ID.

**Pass condition**:

- every response is 404 `PROJECT_NOT_FOUND`, with bodies identical to the random-UUID case apart
  from `correlationId`;
- A's project is unchanged afterwards (same name, revision count, hash);
- B's project list doesn't contain it.

The suite prints a table of operation, status and code, and writes it to
`verify-isolation-result.txt`, which is git-ignored.
