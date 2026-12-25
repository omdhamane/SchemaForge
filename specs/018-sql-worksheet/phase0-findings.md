# Feature 018 — Read-only SQL Worksheet: Phase 0 findings

- **Date**: 2026-12-25
- **Branch**: `spike/018-phase0` (not for merging)
- **Spike code**: `spikes/018/` (S1 `s1-pglast/`, S2 `s2-codemirror/`, S3 `s3-roles/`), workflow
  `.github/workflows/spike-018.yml`. No product code was changed.
- **Evidence**: manually dispatched
  [Spike 018 run 51747055723](https://github.com/omdhamane/SchemaForge/actions/runs/51747055723)
  (`workflow_dispatch`, commit `59ecc43`, all three jobs green: S1 5/5, S2 12/12 Playwright, S3
  29/29; artifacts `spike-018-s1`, `-s2`, `-s3`). The tables quote push run
  [51745756030](https://github.com/omdhamane/SchemaForge/actions/runs/51745756030) (same spike
  code, commit `c34a3e3`); the dispatched run reproduced it within timing noise (e.g. UNION ALL
  analyse p95 101 ms vs 112 ms, sdist build 95 s). Earlier runs
  [51744086699](https://github.com/omdhamane/SchemaForge/actions/runs/51744086699) and
  [51745031549](https://github.com/omdhamane/SchemaForge/actions/runs/51745031549) failed on
  spike-harness bugs (a `%` placeholder, the preview host, probe controls), fixed in the two
  follow-up commits; their S1 numbers match the final run.
- **Where it ran**: GitHub-hosted `ubuntu-latest` (x86_64). arm64 was built and exercised under
  QEMU, so arm64 timings are not meaningful. The workflow runs on manual dispatch, and also on
  pushes to `spike/018-*` that touch the spike. The push trigger is there so the workflow ran (and
  registered) without being on `main`; dispatching it afterwards worked.

## Summary

| Spike | Verdict | One line |
|---|---|---|
| S1 pglast in the engine | **PASS (technical); decided: libpg_query binding instead** | Wheels exist for musllinux x86_64 and aarch64; Trivy is clean; 110/110 corpus queries classified correctly with correct positions; 100 KB analysed in ≤ 112 ms p95. pglast is **GPL-3.0-or-later**. |
| S2 CodeMirror 6 under the CSP | **PASS, with a required mount change** | 0 CSP violations, 0 axe violations, no keyboard trap, and a labelled textbox in Chromium and Firefox, **but only when mounted in a shadow root**. A plain-document mount injects a `<style>` element that `style-src 'self'` blocks. Adds 119.3 KiB gzip. |
| S3 role hardening (PostgreSQL 17.12) | **PASS, with sandbox-db changes** | 29/29 probes pass, each with a positive control. Needs a `pg_hba.conf` regex line, a hardened template database and `GRANT SET ON PARAMETER temp_file_limit`. The external watchdog is required, not optional. |

**Recommendation: go to Phase 1**, with the architecture changes below. The licence condition is
settled (see Decisions): the engine uses a BSD binding to libpg_query, not pglast.

---

## S1 — pglast (engine)

**Setup**: `pglast==7.25` is the v7 line, PostgreSQL **17.7** grammar (libpg_query 17). v8 moves to
PostgreSQL 18. It was added to `services/schema-engine` with `uv add` inside the image build
(`spikes/018/s1-pglast/Dockerfile`), on the engine's pinned `python:3.13-alpine` digest and with
the engine's runtime hardening, and built with `uv sync --no-build` (wheel-only).

| Check | Result | Measurement |
|---|---|---|
| Wheel available, musllinux x86_64 | PASS | `cp313-cp313-musllinux_1_2_x86_64` installed with `--no-build` |
| Wheel available, musllinux arm64 | PASS | `cp313-cp313-musllinux_1_2_aarch64` installed with `--no-build` (QEMU) |
| Engine still starts with pglast | PASS | `import schema_engine.api.app, pglast` on both architectures |
| Image size | PASS | 32.7 MB → 39.0 MB (+6.3 MB amd64, +5.9 MB arm64); pglast itself is 20.7 MB unpacked |
| Build cost if compiled | info | Not needed. Measured anyway: the sdist builds on musl with `build-base linux-headers` in **91–103 s** (amd64) |
| Trivy HIGH/CRITICAL with a fix (ci.yml settings) | PASS | exit 0 for the base image, spike amd64 and spike arm64 |
| Trivy licence scan | **FLAG** | `pglast` **GPL-3.0-or-later**, severity HIGH (restricted). The OS packages flagged (busybox, apk-tools …) are separate programs; pglast is imported into the engine process. |
| Corpus ≥ 60 queries | PASS | 110 queries: 41 allowed, 69 rejected |
| Classification accuracy | PASS | Decision 110/110, reason code 110/110; 0 false allows, 0 false rejects |
| Error positions | PASS | 66/66 positions correct, as line/column in UTF-16 units (BMP, `é`, `😀` cases included); 8 come from a keyword search because the AST node has no location |
| Parse + analyse time, ~100 KB query | PASS | parse 7–12 ms; `analyze_select` p95 67 ms (120 KB wide select list), 112 ms (107 KB, 540-arm UNION ALL), 89 ms (129 KB `IN` list) |
| Prettifier can serve `/sql/format` | **PASS with limits** | 41/41 allowed queries format, are idempotent, and keep the same parse tree. It fails on long UNION chains and handles comments poorly (see limitations). |

**Corpus coverage** (`spikes/018/s1-pglast/corpus.py`):

- Allowed: joins (inner, left, `USING`, `LATERAL`), CTEs (several, recursive), `UNION`,
  `INTERSECT` and `EXCEPT`, window functions (`row_number`, `lag`/`lead` with frames, `WINDOW`),
  scalar, `EXISTS` and `IN` subqueries, derived tables, aggregates with `FILTER`, `DISTINCT` and
  ordered `string_agg`, `ROLLUP`, `DISTINCT ON`, `VALUES`, `TABLE`, `FETCH … WITH TIES`, quoted
  identifiers, and string, dollar-quoted and comment text containing `;`, `DELETE` and `DROP`.
- Rejected: multiple statements; `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `TRUNCATE`; DDL
  (`CREATE`/`DROP`/`ALTER`/`INDEX`/`GRANT`/`CREATE TEMP … AS`); data-modifying CTEs (`DELETE`,
  `INSERT`, `UPDATE`); `SELECT INTO`; `FOR UPDATE`/`SHARE`/`NO KEY UPDATE`/`KEY SHARE`, including
  inside a subquery; `pg_catalog`, `information_schema` and unqualified `pg_*` relations.
- Rejected functions: `set_config`, `pg_sleep`, `pg_advisory_lock`, `lo_import`, `pg_read_file`,
  `current_setting`, `nextval`, `dblink`, `pg_terminate_backend`, `pg_ls_dir`, `pg_notify`,
  `random`, `query_to_xml` and user functions. They are caught anywhere: in the select list,
  `FROM`, `ROWS FROM`, `LATERAL`, CTEs and subqueries, and also when schema-qualified or quoted
  (`pg_catalog.pg_sleep`, `"pg_sleep"`).
- Also rejected: `COPY` (to `STDOUT` and to `PROGRAM`), `SET`, `SHOW`, `EXPLAIN ANALYZE`, `DO`,
  `CALL`, `LOCK`, `BEGIN`, `VACUUM`, `LISTEN`, `PREPARE`, empty input and comment-only input,
  syntax errors, unknown tables and schemas, and `$1` parameters.

**Limitations found**

1. **Licence.** pglast is GPL-3.0-or-later. The engine image is published by `release.yml`, and the
   repository has no licence file. Shipping a GPL library inside the engine needs a decision from
   whoever owns licensing.
   - **Fallback**: libpg_query itself is BSD-3-Clause, and `analyze_select` only walks libpg_query's
     JSON parse tree (`parse_sql_json`). A small ctypes/cffi binding to `pg_query_parse` would keep
     the analyser unchanged, at the cost of compiling libpg_query in the image (about the
     91–103 s measured above, per architecture).
   - The prettifier is pglast-only Python, so `/sql/format` would need another formatter or would
     be dropped from v1.
2. **Positions are bytes in the AST but characters in errors.** libpg_query's JSON `location` is a
   0-based UTF-8 *byte* offset. pglast's `ParseError` and scanner use 0-based *character* offsets.
   Both have to be converted to the editor's UTF-16 columns; the spike does this.
3. **Some nodes carry no location.** `LockingClause`, `IntoClause` and the DML inside a CTE have no
   location. The spike finds the keyword (`FOR`, `INTO`, `DELETE`) with pglast's scanner instead;
   all 8 such positions were correct.
4. **A recursive walker is quadratic.** A UNION ALL chain is a left-deep tree, and nested Python
   generators took 0.7 s on 100 KB. The iterative walker takes 112 ms. Keep it iterative.
5. **Nesting limit.** 1,000 nested parentheses parse fine. 10,000 fail inside the parser with
   `memory exhausted` (a clean syntax error, not a crash). The engine's existing input size limit
   should still apply.
6. **Prettifier problems.**
   - It drops comments by default. `preserve_comments=True` keeps them but moves them
     (`, -- the key\nname`).
   - It recurses once per UNION arm and raises `RecursionError` on the 540-arm query.
   - It takes 200–320 ms on 100 KB.
   - It normalises the SQL (`JOIN` → `INNER JOIN`, adds `AS`, upper-cases keywords).
   - `/sql/format` therefore needs a smaller size cap than the analyser, `preserve_comments=True`, a
     guard that refuses to format when the comment-token count changes, and a "too complex to
     format" error for `RecursionError`.
7. **The analyser is a UX layer and defence in depth, not the boundary.** It can't see everything:
   - Operators resolve to functions it never sees.
   - Casts such as `'name'::regrole` look names up.
   - CTE scoping is simplified (names are global per statement).
   - `EXPLAIN` is refused entirely in v1.

   S3's database controls are what actually contain a query.

## S2 — CodeMirror 6 (web)

**Setup**: a standalone harness page (`spikes/018/s2-codemirror/`), outside the app and its
navigation. It uses `@codemirror/view` 6.44.5, `state` 6.7.6, `commands` 6.11.2, `lang-sql` 6.10.0
(PostgreSQL dialect, session schema for completion), `autocomplete` 6.20.4 and `language` 6.13.1.
`Mod-Enter` is bound at `Prec.highest` and `indentWithTab` is on.

The page is served by `vite preview` with the **production policy from
`apps/web/security/policy.json`**: the CSP `<meta>` tag in the build plus the full header set.
Playwright 1.64.1 drives Chromium and Firefox, with axe-core 4.14.0.

| Check | Chromium | Firefox | Measurement |
|---|---|---|---|
| Zero `securitypolicyviolation` events (edit, complete, run), shadow-root mount | PASS | PASS | 0 events, 0 CSP console messages |
| Same flow, plain-document mount (negative control) | FAIL as expected | FAIL as expected | 2 × `style-src-elem blocked inline` in each browser |
| Styles use `adoptedStyleSheets` | PASS | PASS | 1 constructed sheet with 147 rules on the shadow root; 0 `<style>` elements; `.cm-editor` computes `display: flex` |
| axe, idle and with the completion popup open | PASS | PASS | 0 violations. The first run had `scrollable-region-focusable` (serious) on the popup's listbox; fixed by a non-scrolling, windowed list |
| No keyboard trap | PASS | PASS | See the keyboard table below |
| Labelled textbox for screen readers | PASS | PASS | `role=textbox`, `aria-multiline=true`, accessible name "SQL query", `aria-describedby` with the shortcut help |
| `Mod-Enter` runs, doesn't insert a newline | PASS | PASS | — |
| Bundle size added (gzip level 9) | — | — | **+119.3 KiB gzip** (122,159 B), +102.6 KiB brotli, +369.7 KiB raw |

**Keyboard behaviour** (both browsers identical):

| Action | Result |
|---|---|
| Tab from the control before the editor | Focus enters the editor |
| Tab inside the editor | Indents (`indentWithTab`); focus stays |
| Escape, then Tab | Focus moves to the next control (Run) |
| Escape, then Shift-Tab | Focus moves to the previous control |
| Escape with the completion popup open | Closes the popup; focus stays in the editor |
| Ctrl-M (Shift-Alt-M on macOS) | Toggles tab-focus mode: Tab then moves focus without Escape |

The help text under the label says "Press Escape, then Tab, to leave the editor". It is wired to
the textbox with `aria-describedby`.

**Limitations and required changes**

1. **Mount in a shadow root.** `style-mod` 4.1.5, which CodeMirror uses for its styles, only uses
   `adoptedStyleSheets` when the root is a `ShadowRoot`. On a document that has a `<head>` it
   appends a `<style>` element, which our CSP blocks: the editor renders unstyled (`display: block`,
   no cursor layer).
   - The worksheet must create the view with `root: shadowRoot` inside an open shadow root.
   - The alternatives are a CSP nonce, which needs a per-response nonce from the static Caddy
     container, or `'unsafe-inline'`. Both weaken a policy every other feature relies on.
2. **`aria-labelledby` doesn't cross a shadow boundary.** The label and help text must live inside
   the same shadow root as the editor. Our Tailwind styles don't reach inside it either, so the
   editor theme goes through `EditorView.theme` with design-token values.
3. **The completion list must not scroll** (`maxRenderedOptions: 8` and
   `.cm-tooltip-autocomplete > ul { max-height: none }`). Otherwise axe reports
   `scrollable-region-focusable`.
4. **Load it lazily.** 119 KiB gzip is significant, so CodeMirror should be a dynamic-import chunk
   loaded when the worksheet opens, not part of the main bundle.
5. **Not covered here:** React integration (the spike is framework-free), mobile and touch input,
   right-to-left text, and a screen-reader run with NVDA or VoiceOver (axe and the accessibility
   tree only).

## S3 — role hardening (sandbox-db, PostgreSQL 17.12, in CI)

**Setup**:

- The real `infra/sandbox-db` image, plus the spike overlay `spikes/018/s3-roles/initdb/20-spike-018.sh`.
  It runs as in compose: read-only root, tmpfs data directory, 1 GiB memory, 2 CPUs, as
  `postgres` (70:70) with no capabilities.
- Provisioning mirrors `NpgsqlSandboxDatabase.ProvisionAsync`: database `run_<32 hex>` owned by
  `sandbox_admin`, and role `run_<id>` that owns the tables.
- The spike adds `ro_<id>` with `NOINHERIT` and `CONNECTION LIMIT 2`. It has SELECT on the
  session's tables only, nothing on sequences, and no CREATE or TEMP. It gets CONNECT on its own
  database only.
- Each query runs in `BEGIN READ ONLY` with `SET LOCAL statement_timeout`, `work_mem` and
  `idle_in_transaction_session_timeout`. It goes through `DECLARE … CURSOR` as one prepared
  statement over the extended protocol, and is fetched 500 rows at a time up to the row and byte
  caps.
- An external watchdog (`sandbox_admin`, which has `pg_signal_backend`) calls `pg_cancel_backend`
  at the deadline and `pg_terminate_backend` 2 s later.
- The client is Python with psycopg 3.3.11.

Every probe has a positive control:

| # | Probe | Result | Observed | Positive control |
|---|---|---|---|---|
| 00 | `temp_file_limit` per role | PASS | `ALTER ROLE ro SET temp_file_limit='64MB'` by `sandbox_admin` works (needs `GRANT SET ON PARAMETER`); the role sees 64MB. The role's `SET LOCAL` to −1 **or lower**, and `set_config`, → 42501 | Cluster default 256MB |
| 01 | Memory: 10,000 wide rows (42.8 MiB), 5 MB cap | PASS | Stops at 1,169 rows / 5.24 MB in 0.07 s; client heap peak 5.3 MiB, RSS +9.5 MiB. All 10,000 rows through the cursor: heap 5.4 MiB, RSS +6.3 MiB. No cursor (`fetchall`): heap 52.9 MiB, RSS **+118 MiB** | Table has 10,000 rows |
| 02 | Row cap 10,000 | PASS | 20,000-row query → 10,000 rows, `truncated=rows` | 9,999 rows → not truncated |
| 03 | Own-table SELECT | PASS | `count(*)` join → 2000 | — |
| 04–09 | INSERT, UPDATE, DELETE, TRUNCATE, CREATE, CREATE TEMP | PASS | ro role in RO txn → 25006; ro role in an RW txn (privileges alone) → 42501; through the worksheet cursor → 42601 | The owner in an RW txn succeeds, and the owner in an RO txn → 25006 (READ ONLY alone) |
| 10 | `nextval` | PASS | ro role → 42501 (the privilege check fires before the read-only check) | Owner RW succeeds; owner RO → 25006 |
| 11 | Data-modifying CTE | PASS | RO → 25006; RW → 42501; cursor → 0A000 `DECLARE CURSOR must not contain data-modifying statements in WITH` | Owner RW succeeds; owner RO → 25006 |
| 12 | `FOR UPDATE` | PASS | RO → 25006; RW → 42501 | Owner succeeds |
| 13 | Switching READ ONLY off | PASS | `set_config('transaction_read_only','off')` in the query → 25001. Two statements through the cursor → 42601 `cannot insert multiple commands into a prepared statement`. Over the **simple protocol**, `SET TRANSACTION READ WRITE; INSERT …` got past READ ONLY and was stopped only by privileges (42501) | `transaction_read_only` = on |
| 14 | `set_config('statement_timeout','0')`, then `pg_sleep(60)` | PASS | Stopped at **30.01 s** by `pg_cancel_backend` ("canceling statement due to user request"). In a single statement, the armed `statement_timeout` still fires at 30.01 s | `pg_sleep(1)` completes, no cancel |
| 15 | `count(*) FROM generate_series(1,1e9)` | PASS | 53400 `temp_file_limit (65536kB)` after 0.31 s | 1,000-row series |
| 16 | `generate_series(1,1e9)` streamed | PASS | 53400 after 0.31 s: the function scan materialises before the first row | 1,000 rows |
| 17 | Cross join 2000³, sorted | PASS | 53400 after 2.5 s | 9×9 sorted |
| 18 | Cross join 2000³, `count(*)` | PASS | 57014 at 30.01 s (watchdog) | Small count |
| 19 | Infinite recursive CTE, `count(*)` | PASS | 53400 after 0.86 s (worktable spill) | Finite CTE |
| 20 | Infinite recursive CTE, sorted | PASS | 53400 after 0.65 s | Finite CTE |
| 21 | Idle in transaction | PASS | 25P03 after 3.5 s idle with a 2 s limit | 0.5 s idle succeeds |
| 22 | Admin, file, lock and notify functions | PASS | See "Denied or harmless" below | `pg_try_advisory_xact_lock`, `lower()` work |
| 23 | Catalog leaks (another session is running a marked query) | PASS | Hardened template: `pg_database`, `pg_roles`, `pg_stat_activity`, `pg_stat_get_activity()`, `pg_stat_database`, `pg_get_userbyid` scan, `pg_tablespace_databases`, `pg_locks`, `pg_settings` → all 42501, no other session's names | template0 baseline leaks other sessions' database and role names through `pg_database`, `pg_roles`, `pg_stat_activity`, `pg_stat_database` and a `pg_get_userbyid` OID scan |
| 24 | Third connection | PASS | 53300 `too many connections for role` | Two held connections open; a new one succeeds after release |
| 25 | Another session's database | PASS | ro_A → run_B: 42501 (no CONNECT); ro_A → `postgres` and → the template: 28000 (pg_hba); run_A → run_B: 28000 | ro_A → run_A succeeds |
| 26 | 60 queries/user/hour, 2 concurrent | PASS | 60 queries run, the 61st → `quota`; a 3rd concurrent → `concurrency` | Allowed again after 1 h (fake clock); another user isn't affected |
| 27 | Session end | PASS | Database, ro role and owner role gone; ro login → 28P01 | All three existed before |
| 28 | Session expiry | PASS | Reaper dropped everything 0.08 s after expiry; the running query was ended with 57P01 | All three existed before |

Also measured: provisioning three sessions took 0.81 s. No `run_`/`ro_` databases or roles were
left over. sandbox-db peaked at 275 MiB of its 1 GiB during the probes (data, temp files and
shared buffers).

**Denied or harmless (probe 22)**

| Call | Outcome | Why it's acceptable |
|---|---|---|
| `lo_import('/etc/passwd')` | 42501 | Denied |
| `pg_read_file(...)` | 42501 | Denied |
| `current_setting('data_directory')`, `SHOW data_directory` | 42501 | Denied |
| `dblink_connect` | 42883 | The extension isn't in the image |
| `COPY … TO` a file, `COPY … TO PROGRAM` | 42501 | Denied |
| `COPY` through the cursor | 42601 | Not a SELECT |
| `pg_advisory_lock` | **Allowed** | Harmless: the connection closes after every query, and 0 advisory locks remained afterwards |
| `pg_notify` | **Allowed** | Harmless: notifications are delivered only at commit, and the worksheet always rolls back. Nothing LISTENs |
| `current_setting('server_version')`, `current_setting('work_mem')` | Readable | Harmless |

**What can't be revoked**

- Name-to-OID lookups by cast (`'ro_<id>'::regrole`, `to_regrole`, `has_database_privilege(...)`)
  go through the system caches, not through table permissions. They are existence checks for a
  name you already know, and names carry 128 random bits.
- `current_database()` and `current_user` show the session's own names only.
- Other sessions' **query text** never leaked, even on template0 (`<insufficient privilege>`).
  Only names did.

**Limitations**

1. **The client was Python/psycopg, not the .NET worker.** Two things in Npgsql need checking in
   Phase 1:
   - It sends the cursor as one statement over the extended protocol. By default Npgsql splits SQL
     on `;` on the client and sends a batch, which would re-open probe 13's simple-protocol gap.
     Use raw SQL mode (positional parameters, `Npgsql.EnableSqlRewriting=false`) or the same
     prepared `DECLARE`.
   - Its memory numbers will differ; the shape (bounded by the batch size) won't.
2. **The per-transaction `SET LOCAL temp_file_limit` in the brief isn't possible.** It is a
   superuser-only setting, and the run role is refused even when lowering it. It is a role default
   set by `sandbox_admin` instead.
3. **The watchdog is the real time limit.** `statement_timeout` and `transaction_timeout` can be
   switched off with `set_config` whenever a query is preceded by another statement in the same
   transaction. The worker's existing `WatchAsync` cancel-then-terminate is what stops it
   (30.01 s, inside 30 s ± 3 s).
4. **Temp files share sandbox-db's memory.** They live on the tmpfs data directory, so they count
   against the container's 1 GiB. 64 MB per query × concurrent worksheet queries has to fit next to
   up to 20 API sessions and runs. This needs a global cap on concurrent worksheet queries per
   worker.
5. **Revoking catalog access can break tools that read those catalogs** (psql `\l`, ORMs). Neither
   the worksheet nor Npgsql's type loading reads the revoked views, but Phase 1 should run the
   worker's integration tests against the hardened template.

---

## Settings prototyped

`spikes/018/s3-roles/settings.py` reads `SF_WORKSHEET_*` environment variables:

| Setting | Default | Enforced by |
|---|---|---|
| `TIMEOUT_S` | 30 | `SET LOCAL statement_timeout`, role `transaction_timeout` = timeout + 5 s, and the watchdog's cancel at timeout, then terminate after `TERMINATE_AFTER_S` (2) |
| `MAX_ROWS` | 10,000 | Cursor fetch loop (`truncated: "rows"`) |
| `MAX_BYTES` | 5 MB | Cursor fetch loop (`truncated: "bytes"`) |
| `QUERIES_PER_HOUR` | 60 per user | Sliding-hour counter (in memory in the spike; Redis in the orchestrator) |
| `CONCURRENT` | 2 per user | Counter, plus `CONNECTION LIMIT 2` on `ro_<id>` as the database backstop |
| `WORK_MEM` | 16MB | `SET LOCAL` and role default |
| `TEMP_FILE_LIMIT` | 64MB | Role default via `GRANT SET ON PARAMETER` (can't be `SET LOCAL`) |
| `IDLE_IN_TX_S` | 5 | `SET LOCAL` and role default |

## Required architecture changes

1. **sandbox-db `pg_hba.conf`**: add
   `host /^run_[0-9a-f]{32}$ /^ro_[0-9a-f]{32}$ samenet scram-sha-256` before the `sameuser` line.
   `sameuser` can't let `ro_<id>` into `run_<id>`, so the CONNECT privilege (granted on its own
   database only) decides which database. Verified by probe 25.
2. **sandbox-db init: a hardened template.** Create `sf_worksheet_template` with `IS_TEMPLATE`,
   with SELECT/EXECUTE revoked from PUBLIC on the catalog views and functions listed in
   `20-spike-018.sh`.
   - Worksheet sessions must use `CREATE DATABASE … TEMPLATE sf_worksheet_template`.
   - Catalog ACLs are per database, and `sandbox_admin` isn't a superuser, so it can't harden a
     database cloned from `template0`.
   - Consider using the template for runs and API sessions too.
3. **sandbox-db init: `GRANT SET ON PARAMETER temp_file_limit TO sandbox_admin`**, so each `ro_`
   role gets a lower `temp_file_limit` default.
4. **Worker provisioning**:
   - create `ro_<id>` (`NOINHERIT`, `CONNECTION LIMIT` = per-user concurrency, role defaults
     including `default_transaction_read_only=on`);
   - `GRANT CONNECT` on its database and `USAGE` on `public`;
   - after the script loads, `GRANT SELECT` on the session's tables only.

   The sweeper and teardown must also match `ro_` names (`ListRunNamesAsync` matches `^run_` only
   today).
5. **Worker executor**:
   - `BEGIN READ ONLY`, then the `SET LOCAL`s;
   - one prepared `DECLARE … NO SCROLL CURSOR FOR <query>` over the extended protocol (never a
     client-side split), then `FETCH` in batches up to the row and byte caps;
   - always `ROLLBACK`, then close the connection;
   - reuse `WatchAsync` for cancel-then-terminate.
6. **Orchestrator**: per-user hourly quota and concurrency in Redis, plus a global cap (decided:
   4 per worker, configurable) on concurrent
   worksheet queries per worker (temp files share the 1 GiB tmpfs).
7. **Engine**: an `analyze_select` endpoint built on libpg_query's JSON tree:
   - positions returned as UTF-16 line and column;
   - the iterative walker;
   - an allowlist of immutable/stable functions;
   - relations limited to the session's tables (passed in by the caller) and CTE names.

   It is a UX and defence-in-depth layer; the database is the boundary.
8. ~~**Engine `/sql/format`**~~ — **dropped from v1** (see Decisions). The notes are kept for
   later:
   - pglast `prettify(preserve_comments=True)` with its own size cap;
   - a comment-count guard;
   - `RecursionError` → "too complex to format";
   - run off the event loop.
9. **Web**:
   - mount CodeMirror in an open shadow root (`root: shadowRoot`), with the label and help inside
     it;
   - theme through `EditorView.theme`;
   - a non-scrolling completion list;
   - a lazy-loaded chunk (+119 KiB gzip).

## Decisions (2026-12-25)

1. **Parser: the BSD route.** A thin ctypes binding to libpg_query 17-6.2.5 (BSD-3-Clause), built
   in a build stage of the engine image, as planned in
   [bsd-parser-binding-plan.md](bsd-parser-binding-plan.md). `analyze_select` stays unchanged: it
   keeps walking libpg_query's JSON tree. **pglast is removed** and is not a fallback. Spike S1b is
   not run separately; its checks (corpus, timings, `cursorpos` base, reproducible build, image
   size, Trivy) become acceptance tests of phase 1c.
2. **No `/sql/format` in v1.** Architecture change 8 is dropped, and the binding doesn't bind the
   deparser.
3. **Global budget: 4 concurrent worksheet queries per worker**, configurable. It sits alongside
   the per-user limits, which also stay configurable: 30 s timeout, 10,000 rows, 5 MB, 60
   queries per user per hour, 2 concurrent per user.

## Updated plan

| Phase | Work | Depends on |
|---|---|---|
| 0 (this) | Spikes S1–S3, findings | — |
| 1a | ADR: worksheet isolation. Records the hba regex, the hardened template, `GRANT SET`, the ro role, the cursor-only executor, the watchdog as the time limit, what can't be revoked, and the parser decision (libpg_query binding) | Decisions above |
| 1b | sandbox-db changes (items 1–3) and the worker's provisioning, teardown, sweeper and executor (items 4–5), with the S3 probes ported to the worker's Testcontainers integration tests, including the Npgsql single-statement check | 1a |
| 1c | Engine: the libpg_query binding and `analyze_select` (item 7); no `/sql/format`. The 110-query corpus becomes the contract test suite, and the 100 KB timing a performance test. S1b's checks (`cursorpos` base, reproducible build, image size, Trivy) are acceptance tests | Decisions above |
| 1d | Orchestrator and gateway: the worksheet API, settings, per-user quota and concurrency in Redis, the global budget of 4 per worker (item 6), and AsyncAPI and OpenAPI contracts | 1b |
| 1e | Web: the worksheet panel with CodeMirror in a shadow root, lazy-loaded; results grid with truncation notices; e2e under the CSP; axe; keyboard tests ported from S2 | 1c, 1d |
| 1f | Security review of the whole path; an NVDA/VoiceOver pass | 1b–1e |

## Reproduce

- **CI**: Actions → **Spike 018** → *Run workflow* on `spike/018-phase0`, or push a change under
  `spikes/018/`.
- **S1 locally (no Docker)**:
  `uv venv --python 3.13 && uv pip install pglast==7.25 && python spikes/018/s1-pglast/run_corpus.py`.
- **S2 locally**: `cd spikes/018/s2-codemirror && npm ci && npx playwright test`.
