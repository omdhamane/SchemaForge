# Security review notes: Read-only SQL Worksheet

ADR-0018 records the decision. These notes list the threats this change adds, what stops each
one, and which test shows it.

## The boundary

User-typed SQL reaches PostgreSQL. The parser gate in the engine is a usability layer: it gives
early, positioned refusals. It is **not** the boundary. The database is the boundary: whatever
the gate lets through runs as `ro_<id>`, inside `BEGIN READ ONLY`, as one cursor.

| Threat | Control | Test |
| --- | --- | --- |
| Writes (DML, DDL, TRUNCATE, temp tables) | READ ONLY transaction; `ro_` has SELECT only; default_transaction_read_only | `P04_P09_*`: 25006 and 42501, each with an owner control |
| Turning read-only off (`SET TRANSACTION READ WRITE`, `set_config('transaction_read_only')`) | One statement per protocol message (positional-parameter raw mode, so Npgsql never splits); 25006 inside the transaction | `P13_*`: "cannot insert multiple commands", count unchanged |
| Sequences, data-modifying CTEs, row locks | Privileges and READ ONLY; also refused by the gate | `P10_*`, `P11_P12_*` |
| Long or runaway queries | `statement_timeout`; a watchdog that cancels at the timeout and terminates 2 s later; `transaction_timeout` | `P14_*` (`set_config('statement_timeout','0')` still stopped) |
| Disk and memory use | `temp_file_limit` 64 MB as a role default the role can't change (`GRANT SET` to `sandbox_admin` only); `work_mem` 16 MB; row and byte caps while fetching | `P00_*`, `P15_P20_*`, `P01_*`, `P02_*` |
| Holding a transaction open | `idle_in_transaction_session_timeout` 5 s | `P21_*` |
| Server files and programs | No superuser or `pg_*_server_files`; no dblink | `P22_*` |
| Seeing other sessions (names, roles, queries, locks, settings) | `sf_worksheet_template` revokes PUBLIC on the catalog views and functions | `P23_*` with a template0 control that leaks |
| Reaching another session's database or a system database | hba regex line (`ro_` only to `run_`); CONNECT only on its own database | `P25_*`: 42501 and 28000 |
| Too many connections | `CONNECTION LIMIT` = per-user concurrency | `P24_*`: 53300 → WORKSHEET_BUSY |
| Leftover roles and databases | Teardown drops `ro_`; the sweeper lists `ro_` roles as their run | `P27_P28_*`, `Sweep_*`, verify-sandbox W1 |

## Fair sharing

- Per user: 60 queries an hour and 2 at once. Per worker: 4 at once.
- One Lua script reserves all three, so concurrent requests can't exceed them. A refusal counts
  nothing.
- "Running" entries are scored by deadline, so an orchestrator crash can't leak a slot.
- The worker keeps its own per-worker counter as a second check.
- The worker answers queries off the consumer's dispatch thread, so four 30 s queries can't block
  cancels or API-session calls.

## Ownership

- Every worksheet route checks that the session's owner is the token subject and that the
  session belongs to the project.
- Anything else gets the same 404 `WORKSHEET_SESSION_NOT_FOUND`. verify-isolation checks start,
  get, query, cancel and end as another user, against a random ID and a malformed ID.

## Disclosure

- Logs carry the query's length, its SHA-256, the outcome, rows, truncation and time. They never
  carry the SQL text or values, in the orchestrator or the worker.
- Database error messages go through the worker's sanitiser, then the orchestrator's second scan.
  `run_<id>` and `ro_<id>` become `run` and `reader`; addresses, service names, paths and the
  server version are redacted.
- Result values are the user's own data and are returned unchanged.

## Supply chain

- libpg_query 17-6.2.5 (BSD-3) is built from source in the engine image. The source is pinned by
  SHA-256 in `native/libpg_query.lock`.
- CI checks the project's security advisories against the lock's `reviewed` date.
- `test_no_gpl_parser.py` fails if pglast (GPL) is installed.
- The CodeMirror packages are pinned to exact versions.
- The editor runs under the unchanged CSP: style-mod uses constructed style sheets in a shadow
  root, and the e2e records zero `securitypolicyviolation` events.

## Residual risks, accepted

- A PostgreSQL bug reachable from a read-only SELECT. Mitigations: the gate's function
  allowlist, the container and network isolation of ADR-0012, and local, trusted use only.
- Planner-heavy queries. These are bounded by the timeout, `work_mem` and `temp_file_limit`.
