# ADR-0018: The sandbox accepts user-typed read-only queries (SQL Worksheet)

- **Status**: Accepted
- **Date**: 2026-12-25
- **Feature**: `specs/018-sql-worksheet`
- **Expands**: Constitution IV.6 and ADR-0012 decision 4 (what the sandbox accepts)
- **Evidence**: `specs/018-sql-worksheet/phase0-findings.md` (spikes S1–S3)

## Context

The SQL Worksheet lets a signed-in user type a SELECT and run it against a short-lived copy of a
saved schema and its sample rows. Until now the sandbox ran only SQL that SchemaForge generated:
the engine's script (ADR-0012, ADR-0016) and the Try API runner's parameterized statements
(ADR-0017). This is the first time **SQL that a user typed** reaches `sandbox-db`, so it needs its
own decision.

## Decision

1. **The database is the boundary.** A worksheet query is contained by PostgreSQL, not by a
   parser:
   - it runs as a read-only role `ro_<id>` that can SELECT the session's tables and nothing else;
   - inside `BEGIN READ ONLY`, with the limits set as role defaults and `SET LOCAL`;
   - as **one** prepared `DECLARE worksheet NO SCROLL CURSOR FOR <query>` over the extended
     protocol, so a second statement is a protocol error (42601), never a batch;
   - fetched in batches of 500 up to the row and byte caps, and always rolled back.
2. **The parser gate is a UX and defence-in-depth layer.** The schema engine analyses each query
   with PostgreSQL 17's grammar and allows one SELECT, VALUES or TABLE statement over the session's
   tables and an allowlist of immutable/stable functions. It gives the user a reason and a
   position. It is not relied on for containment: operators resolve to functions it never sees,
   casts look names up, and CTE scoping is simplified.
3. **The read-only role** (`NOINHERIT`, `CONNECTION LIMIT` = per-user concurrency, default 2):
   - `CONNECT` on its own database only, `USAGE` on `public`, `SELECT` on the session's tables;
   - no `CREATE`, no `TEMP`, no sequence or function rights beyond PUBLIC's;
   - role defaults: `default_transaction_read_only=on`, `statement_timeout`,
     `transaction_timeout` (timeout + 5 s), `idle_in_transaction_session_timeout` (5 s),
     `lock_timeout`, `work_mem` (16 MB), `search_path=public`, `temp_file_limit` (64 MB).
4. **The hardened template.** `sandbox-db` init creates `sf_worksheet_template` (`IS_TEMPLATE`) in
   which PUBLIC can't read the catalog views and functions that reveal other databases, roles,
   sessions, locks or settings (`pg_database`, `pg_roles`, `pg_authid`-backed views,
   `pg_stat_activity` and the `pg_stat_get_*` functions, `pg_stat_database`, `pg_get_userbyid`,
   `pg_tablespace_databases`, `pg_locks`, `pg_settings`, …). Catalog ACLs are per database and
   `sandbox_admin` isn't a superuser, so the hardening must live in a template; worksheet databases
   are created with `TEMPLATE sf_worksheet_template`.
5. **Client authentication.** `pg_hba.conf` gains
   `host /^run_[0-9a-f]{32}$ /^ro_[0-9a-f]{32}$ samenet scram-sha-256` before the `sameuser`
   line. A read-only role can reach only worksheet session databases, and the `CONNECT` privilege
   decides which one. `postgres`, `template1` and the template stay unreachable (28000).
6. **`GRANT SET ON PARAMETER temp_file_limit TO sandbox_admin`.** `temp_file_limit` is
   superuser-only; this lets the worker give each `ro_` role a lower default. The role itself still
   can't change it (42501).
7. **The watchdog is the time limit.** `statement_timeout` can be switched off by `set_config` in
   the same transaction, so the worker's external watchdog (`sandbox_admin` with
   `pg_signal_backend`) calls `pg_cancel_backend` at the timeout (30 s) and `pg_terminate_backend`
   2 s later, as it does for runs. A user's Cancel uses the same path.
8. **Fair sharing.** Per user: 60 queries per hour and 2 at once. Per worker: at most 4 worksheet
   queries at once (temp files live on `sandbox-db`'s 1 GiB tmpfs: 4 × 64 MB). All are settings.
   Beyond the per-worker budget a query is refused at once (503 `WORKSHEET_CAPACITY`), not queued.
9. **Lifetime.** A worksheet session lives at most 15 minutes from start, like an API session
   (ADR-0017), and is torn down on close, by the worker's and the orchestrator's reapers, and by
   the sweeper, which now matches `ro_<id>` roles as well as `run_<id>`.
10. **Parser licence.** The engine uses a SchemaForge-owned ctypes binding to **libpg_query
    17-6.2.5** (BSD-3-Clause; PostgreSQL 17.7 grammar), built in a build stage of the engine image.
    pglast (GPL-3.0-or-later) is not used. Only `pg_query_parse_opts`, `pg_query_scan` and the
    free functions are bound; normalize, fingerprint, deparse and PL/pgSQL are not. The version,
    URL and SHA-256 are pinned in `services/schema-engine/native/libpg_query.lock`, and the licence
    ships in `/app/licenses/`.
11. **Logging.** Logs, traces and metrics never contain a query's text or result values: only its
    length, a SHA-256 fingerprint, the outcome code, the row count, the truncation and the
    duration (Constitution VII.2).

## What can't be revoked

- Name-to-OID lookups by cast (`'ro_<id>'::regrole`, `to_regrole`, `has_database_privilege`) use
  the system caches, not table permissions. They confirm a name you already know; names carry 128
  random bits.
- `current_database()` and `current_user` show the session's own names.
- `pg_advisory_lock` and `pg_notify` are allowed by PostgreSQL. They are harmless here: the
  connection closes after every query, and notifications are delivered only at commit, which
  never happens.

## Why ADR-0012 stays true

- The networks, containers and disposability are unchanged; the database is provisioned by the
  same code as a run, and lives no longer than an API session.
- T1 changes from "user SQL never reaches the executor" to "user SQL reaches it only as a single
  read-only cursor of a role that can read its own tables". T2 (files, programs), T3 (network) and
  T4 (other runs) are now also defended against hostile SQL, and the containment suite keeps a
  probe for each (S3 probes 00–28, ported to the worker's integration tests).
- Local, trusted use only (decision 1 of ADR-0012) still applies.

## Alternatives considered

| Option | Why not |
|---|---|
| Rely on the parser gate alone | A parser can't see operator functions or cast lookups; containment must not depend on it |
| pglast | GPL-3.0-or-later inside the published engine image |
| Cluster-wide catalog hardening | Needs a superuser at run time; a template is set up once at init |
| `SET LOCAL temp_file_limit` | Superuser-only, refused even when lowering; a role default works |
| Queueing at worker capacity | Credentials live only on the session's worker; a hidden wait is harder to explain than 503 |

## Consequences

- `sandbox-db` init changes (hba line, template, `GRANT SET`), so its image changes.
- The engine image gains a native library and a build stage (about 90–100 s uncached).
- Trivy can't see the hand-built `.so`; the lock file and a periodic advisory check replace it.
- Tools that read the revoked catalogs (psql `\l`, some ORMs) don't work inside worksheet
  databases. Neither the worksheet nor Npgsql's type loading needs them.
