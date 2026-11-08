# ADR-0009: Disposable PostgreSQL 17 in CI to verify golden SQL

- **Status**: Accepted
- **Date**: 2026-11-08
- **Feature**: `specs/003-schema-engine` (FR-060, SC-006, SC-008, SC-009; Clarifications Q3)
- **Deciders**: Project owner (Om Dhamane)
- **Approved**: 2026-11-08 by Om Dhamane (project owner), after the implementation results
- **Constitution**: IV.3 (no untrusted SQL against a persistent application database), V.3, V.8,
  IX.1, I.4

## Context

The schema engine generates PostgreSQL 17 DDL and must never execute SQL (FR-022, IV.3). Golden
files prove the output is stable, but not that PostgreSQL accepts it, nor that PostgreSQL invents
no constraint or index names (SC-006). Only a real PostgreSQL can prove that. A database in CI is
new infrastructure, so IX.1 requires this ADR, and IV.3 requires showing why running SQL in it is
allowed.

## Decision

1. A CI job `sql-golden` runs a `postgres:17-alpine` **service container** (pinned by digest). The
   same check runs locally with `pnpm sql:verify`, which starts a throwaway container with
   `docker run --rm` and no volume.
2. For each golden file in `packages/contracts/fixtures/sql/v1/` the check creates a fresh
   database, applies the script with `psql -v ON_ERROR_STOP=1 --single-transaction`, then fails if
   any `pg_constraint` name (`contype` `p`, `u`, `f`) or `pg_indexes.indexname` is not an explicit
   name in the script. For the injection fixture it also checks that exactly the model's tables
   exist.
3. The database exists only for the job's duration and is discarded with the container.

## Why Constitution IV.3 holds

IV.3 forbids executing **untrusted** SQL against a **persistent application** database.

- **Not persistent**: the database lives for one CI job or one local command, with no volume.
- **Not an application database**: it is never part of the product, the Compose stack or any
  deployment; no service connects to it.
- **Not untrusted input**: it runs only scripts the engine generated from committed fixtures,
  reviewed in pull requests. It never receives user input.
- The engine itself still has no database driver (checked by a test over `uv.lock`).

## Measured results (implementation, 2026-11-08)

- `pnpm sql:verify` locally: PostgreSQL 17.11, 23 golden scripts applied, 0 failures; every
  database held exactly the model's tables and only names the script set (perf model: 100 tables,
  342 names).
- Negative controls: a script with one `CONSTRAINT <name>` removed is reported (PostgreSQL invents
  the name); without the script's `SET LOCAL standard_conforming_strings = on`, the backslash
  fixture fails in a session with that option off.
- As built, psql runs inside the pinned PostgreSQL 17 image locally and in CI (no service container:
  the runner's psql is an older major version), and scripts are applied without
  `--single-transaction` because each is one transaction already.
- CI `sql-golden` job: see the pull request's checks (first run after this push).

## Alternatives considered

| Option | Why not |
|---|---|
| A SQL parser library instead of PostgreSQL (for example `pglast`) | Parses but doesn't create objects, so it can't show which names PostgreSQL would invent, nor catch semantic errors (missing referenced unique key, type mismatches) |
| Golden files only | Proves stability, not validity (SC-009 unmet) |
| A PostgreSQL container in the Compose stack | Would make a database part of the product's local environment and invite executing user SQL there; the sandbox feature decides that separately (IV.4 – IV.6) |

## Consequences

- One more CI job (about 30 s with the image cached); the image is scanned like other pinned
  images.
- A golden change that PostgreSQL rejects fails CI before merge.
- The check doesn't cover the sandbox feature's needs; that feature gets its own isolation ADR.
