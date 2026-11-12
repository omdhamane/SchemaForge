# ADR-0010: PostgreSQL databases for the identity and project services

- **Status**: Accepted
- **Date**: 2026-11-10
- **Feature**: `specs/004-identity-projects` (FR-043, FR-050 – FR-052, SC-009; research R2, R3, R15, R17)
- **Deciders**: Project owner (Om Dhamane)
- **Approved**: 2026-11-12 by Om Dhamane (project owner), after the implementation results
- **Constitution**: II.1 – II.2 (a service owns its data store), IV.7 (no committed secrets), IX.1 (new infrastructure needs an ADR)

## Context

Feature 004 adds the first persistent data: user accounts and sessions (identity-service), and
projects with their revision history (project-service). Constitution II.2 forbids a service from
reading another service's database. Feature 002 FR-022 and Constitution IV.7 require the local
stack to start with no `.env` and no committed secret. PostgreSQL 17 is already the version the
project pins (ADR-0009).

## Decision

| Item | Decision |
|---|---|
| Engine | PostgreSQL 17, from one thin image `infra/postgres/Dockerfile` (`postgres:17-alpine` pinned by digest, `gosu` removed, runs as `70:70` from the start) |
| Containers | one per service: `identity-db`, `project-db`, each with its own named data volume |
| Networks | each database is on its own internal network (`identity-data`, `project-data`) with only its service and that service's migrator. No other container can open a connection to it |
| Roles | `<svc>_owner` owns the schema and is used only by a one-shot migrator container (`identity-migrate`, `project-migrate`: the service image with `--migrate`). `<svc>_app` is the runtime login with DML rights only; on `revisions` it has only `SELECT` and `INSERT`, so history is append-only even if the service has a bug (SC-009) |
| Credentials | on the first start of a database volume, the image's entrypoint wrapper writes random passwords (32 bytes, base64url) for the owner, the app role and the superuser to a credentials volume, mode 0440, group 70. Compose mounts the `owner` subpath only into the migrator and the `app` subpath only into the service, both read-only; those containers get the supplementary group 70 to read them. Nothing is committed and no `.env` is needed |
| Hardening | read-only root filesystem, all capabilities dropped, `no-new-privileges`, tmpfs for `/tmp` and `/var/run/postgresql`, no published port |
| Migrations | EF Core 10 migrations, applied by the migrator before the service starts (`depends_on: service_completed_successfully`); grants are part of the migrations |

## Alternatives considered

| Option | Why not |
|---|---|
| One PostgreSQL server with two databases | One container fewer, but both services could reach the same server, and a superuser mistake crosses the service boundary |
| Running migrations at service start with the owner role | The long-running service would hold DDL rights for its whole life |
| Passwords in `compose.yaml` or `.env.example` | Committed secrets (IV.7) |
| Rotating passwords at every start with `ALTER ROLE` | Needs the server to run before the entrypoint finishes, and re-reads in the services; more moving parts for a local stack |
| `trust` authentication on the internal network | No login role at all, contradicting FR-043 |

## Consequences

- Two more long-running containers and two one-shot jobs in the local stack.
- Deleting a credentials volume without its data volume makes that database refuse the new
  passwords; `docker compose down -v` resets both together (documented in the service READMEs and
  the quickstart).
- `verify-stack.mjs` checks the network isolation, the hardening, the file modes and that the app
  role can't change revisions or create tables.
- A production deployment uses managed databases and a secret store; that is a later ADR.
