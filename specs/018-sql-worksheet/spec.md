# Feature Specification: Read-only SQL Worksheet

**Feature Branch**: `018-sql-worksheet`

**Created**: 2026-12-25

**Status**: Draft

**Input**: User description: "Feature 018: read-only SQL Worksheet (see
specs/018-sql-worksheet/phase0-findings.md and bsd-parser-binding-plan.md for Phase 0 results and
decisions). Decisions: a thin BSD binding to libpg_query with `analyze_select` unchanged and pglast
removed; no `/sql/format` in v1; a global budget of 4 concurrent worksheet queries per worker,
configurable. Limits stay configurable: 30 s, 10,000 rows, 5 MB, 60 queries/user/hour, 2 concurrent
per user. Follow the updated plan 1a–1f and all the required architecture changes."

## Context

What this feature builds on:

- **The sandbox** (feature 005, ADR-0012, ADR-0013). Disposable PostgreSQL databases on the
  internal `sandbox` network with no egress. Each has its own database and role, and is dropped
  afterwards. Constitution IV.6: the sandbox accepts only engine-generated SQL until an ADR
  expands it.
- **API sessions** (feature 013, ADR-0017). A session database built from the engine's script for
  a saved revision (schema and sample rows) lives at most 15 minutes. The orchestrator routes
  calls to the worker that holds it, and teardown happens on close, on expiry, and by the
  reaper and sweeper.
- **Phase 0** ([phase0-findings.md](phase0-findings.md)). It proved:
  - a parser gate (S1);
  - a CSP-safe editor (S2);
  - a database-side containment of read-only roles (S3, 29/29 probes).

  It also listed the architecture changes this feature must make.

This feature is the first time the sandbox runs **SQL that a user typed**. The database is the
boundary: a read-only role, a read-only transaction, limits and an external watchdog. The parser
gate is a user-experience and defence-in-depth layer in front of it.

## Clarifications

### Session 2026-12-25

- Q: Is a worksheet session its own sandbox session, or does it reuse a running Try API session? →
  A: **Its own session** (recommended). Try API can change rows, so a shared database wouldn't show
  the revision's sample data. A separate session also keeps the read-only role and the hardened
  template out of Try API. It is provisioned by the same code path, with separate quotas.
- Q: Can the user stop a query that is still running? → A: **Yes, a Cancel button** (recommended).
  While a query runs, Run becomes Cancel. Cancel asks the worker to cancel the backend, the same
  way the watchdog does. The answer is `QUERY_CANCELLED`, and the query still counts against the
  hourly quota.
- Q: What do logs and traces record about a query? → A: **Never the SQL text or result values**
  (recommended): only its length, a SHA-256 fingerprint, the outcome code, the row count, the
  truncation and the duration. User SQL may contain personal data (Constitution VII.2).
- Q: What happens when the session's worker already runs 4 worksheet queries? → A: **Refuse at
  once** (recommended), with 503 `WORKSHEET_CAPACITY` and `Retry-After: 2`. Don't queue. A
  session's database credentials live only on its worker, so another worker can't run the query,
  and an immediate answer is easier to explain than a hidden wait.
- Q: Is the SQL text kept when the worksheet is closed and opened again? → A: **Kept in memory per
  project for the page's lifetime** (recommended), not saved to the server or to local storage.
  Saving and history are out of scope for v1.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Run a SELECT and see the rows (Priority: P1)

A signed-in user with a saved project opens **SQL Worksheet** in the editor. SchemaForge starts a
worksheet session: a fresh database with the schema and its sample rows. The user types
`SELECT * FROM customer WHERE id > 1`, presses **Run** (or Ctrl+Enter), and sees a results grid
with the column names and types, the rows, the row count and how long the query took.

**Why this priority**: This is the feature: asking questions of your own schema and data in SQL.

**Independent Test**: Open the worksheet on a project with rows, run a SELECT on a table, and see
the matching rows, the columns, a row count and a time in milliseconds.

**Acceptance Scenarios**:

1. **Given** a saved project with tables and rows, **When** the user opens the worksheet, **Then**
   a session starts, and the worksheet shows the editor, the session's tables and when the session
   ends.
2. **Given** a ready session, **When** the user runs a SELECT (joins, CTEs, UNION, window
   functions, subqueries and aggregates included), **Then** the grid shows its columns (name and
   type) and rows, the row count and the elapsed time.
3. **Given** a ready session, **When** the user types, **Then** keywords, the session's table names
   and their column names are offered as completions.
4. **Given** a project whose model is invalid, **When** the user opens the worksheet, **Then** no
   session starts, and the refusal explains it (`MODEL_INVALID`), as the sandbox does.

---

### User Story 2 - Statements that aren't a plain SELECT are refused with a reason (Priority: P1)

The user tries `DELETE FROM customer`, then `SELECT pg_sleep(60)`, then
`SELECT * FROM pg_roles`. Each is refused before it reaches the database, with a message saying
why and the line and column where the problem is, marked in the editor.

**Why this priority**: The worksheet is read-only. Users must understand why something isn't
allowed, and nothing they type may change the data or reach outside their session.

**Independent Test**: Run each refused category and see a refusal with a reason and a marked
position; nothing changes in the database (a later SELECT returns the same rows).

**Acceptance Scenarios**:

1. **Given** a ready session, **When** the user runs more than one statement, **Then** the query is
   refused (`QUERY_NOT_ALLOWED`, reason `multiple`), pointing at the second statement.
2. **Given** a ready session, **When** the user runs a refused query, **Then** it is refused with
   its reason and position. Refused queries are:
   - INSERT, UPDATE, DELETE, MERGE, TRUNCATE, any DDL, COPY;
   - a data-modifying CTE, SELECT INTO, or FOR UPDATE/SHARE;
   - SET, SHOW, EXPLAIN, DO, CALL, LOCK, a transaction command, LISTEN/NOTIFY, PREPARE;
   - a query that reads a system catalog or `information_schema`, or a table outside the session;
   - a query that calls a function outside the allowed immutable/stable list (for example
     `set_config`, `pg_sleep`, `pg_advisory_lock`, `lo_import`, `pg_read_file`,
     `current_setting`, `nextval`, `dblink`).
3. **Given** a ready session, **When** the query has a syntax error, **Then** it is refused
   (`SQL_SYNTAX`) with PostgreSQL's parser message and the position.
4. **Given** any refused query, **Then** the editor marks the position, the message names the
   problem, and the database was not contacted.

---

### User Story 3 - Big or slow queries are stopped, and the user is told (Priority: P1)

The user runs a query that returns 50,000 rows, one that returns huge rows, one that runs for
minutes, and one that would need gigabytes of temporary space. The first two show the rows that
fit and say the result was cut off. The last two are stopped, with a message that says which limit
was hit.

**Why this priority**: Shared sandbox capacity must stay available; users need to know why a
result is partial or missing.

**Acceptance Scenarios**:

1. **Given** a ready session, **When** a result has more than 10,000 rows, **Then** the first
   10,000 are shown with a "first 10,000 rows" notice (`truncated: rows`).
2. **Given** a ready session, **When** a result exceeds 5 MB, **Then** the rows that fit are shown
   with a notice (`truncated: bytes`).
3. **Given** a ready session, **When** a query runs longer than 30 s, **Then** it is stopped within
   30 s ± 3 s and the user sees `QUERY_TIMEOUT`. This holds even if the query tries to change its
   own timeout.
4. **Given** a ready session, **When** a query exceeds its temporary-space limit, **Then** it is
   stopped and the user sees `QUERY_RESOURCE_LIMIT`.
5. **Given** a ready session, **When** a query fails in the database (for example division by
   zero, or a bad cast), **Then** the user sees `QUERY_ERROR` with PostgreSQL's sanitised
   message.
6. **Given** a running query, **When** the user chooses **Cancel**, **Then** the query is stopped
   within 2 s and the user sees `QUERY_CANCELLED`.

---

### User Story 4 - Quotas and fair sharing (Priority: P2)

A user runs many queries in an hour, or several at once from two tabs. They are told when they hit
a limit and when they can try again. When the worker is busy with other users' queries, they are
told to retry shortly.

**Acceptance Scenarios**:

1. **Given** a user who ran 60 queries in the last hour, **When** they run another, **Then** 429
   `WORKSHEET_QUERY_QUOTA` with `Retry-After`.
2. **Given** a user with 2 queries running, **When** they start a third, **Then** 429
   `WORKSHEET_BUSY` with `Retry-After`.
3. **Given** the session's worker already running 4 worksheet queries, **When** another arrives,
   **Then** it is refused at once with 503 `WORKSHEET_CAPACITY` and `Retry-After: 2`. It is not
   queued.
4. **Given** an active worksheet session, **When** the user starts another, **Then** 429
   `WORKSHEET_SESSION_QUOTA`. The same code is returned after 10 starts in an hour.

---

### User Story 5 - The session ends and is cleaned up (Priority: P1)

The worksheet shows when the session ends. When the user closes it, chooses **End session**, or 15
minutes pass, the database and both of its roles are dropped. Later queries answer 410
`WORKSHEET_SESSION_ENDED`.

**Acceptance Scenarios**:

1. **Given** a ready session, **When** the user closes the worksheet or chooses End session,
   **Then** the session ends, and its database, its owner role and its read-only role are dropped.
2. **Given** a ready session, **When** 15 minutes have passed since it started, **Then** it ends by
   itself (a running query is stopped), the worker drops it even if the orchestrator is
   unreachable, and the worksheet says so.
3. **Given** a worker restart, **Then** the startup sweep drops every worksheet database and role
   that no live session holds.

### Edge Cases

- The query text is limited to 100 KB. Longer text answers 413 `QUERY_TOO_LARGE`.
- An empty query, or one with only comments, is refused (`QUERY_NOT_ALLOWED`, reason `empty`).
- A trailing `;` is allowed. A `;`, `DELETE` or `DROP` inside a string, dollar quote or comment is
  just text.
- Positions count lines from 1 and columns from 1 in UTF-16 code units, as the editor does, also
  after non-ASCII characters and emoji.
- A result with zero rows shows the columns and "0 rows".
- A result with duplicate column names (`SELECT 1 AS a, 2 AS a`) shows both.
- Values are shown as PostgreSQL's text output. NULL is shown distinctly from the text `NULL`.
- Another user's session, or an unknown session ID, answers 404 `WORKSHEET_SESSION_NOT_FOUND`, in
  the same way.
- Queries in one session can't see or reach any other session's database, roles, names or query
  text.

## Requirements *(mandatory)*

### Functional Requirements

**Sessions**

- **FR-001**: A signed-in user can start a worksheet session for a revision of their own project
  (the latest when none is given). The request carries only `{ "revision": n | null }`.
- **FR-002**: Starting a session provisions a sandbox database exactly as an API session does:
  - the engine's script for the revision (schema and rows), under the sandbox's 30 s deadline and
    256 MB limit;
  - the database is cloned from the **hardened worksheet template**;
  - a **read-only role** is created that can SELECT the session's tables and nothing else.

  The response returns the session with its tables and columns.
- **FR-003**: A session lasts at most **15 minutes from its start**. It ends earlier when the user
  ends it or closes the worksheet. When it ends, its database and both roles are dropped, and a
  running query is stopped.
- **FR-004**: The worker ends its own worksheet sessions at expiry without a message from the
  orchestrator. The orchestrator also ends expired sessions it knows about. The worker's sweeper
  drops worksheet databases and read-only roles that no live session holds.
- **FR-005**: A session belongs to the user who started it. Every other caller gets 404, the same
  answer as for an unknown ID.
- **FR-006**: Per user: one active worksheet session, and 10 sessions started per hour. Refusals
  are 429 `WORKSHEET_SESSION_QUOTA` with `Retry-After`.

**Query gate (engine)**

- **FR-010**: Before a query reaches a worker, the schema engine analyses it with PostgreSQL 17's
  grammar against the session's table names. It allows exactly one SELECT, VALUES or TABLE
  statement that:
  - reads only the session's tables (schema `public`) and CTE names;
  - calls only functions on an immutable/stable allowlist;
  - has no data-modifying CTE, SELECT INTO, row-locking clause or parameters.
- **FR-011**: A refusal answers 422 with the error envelope, plus `reason` and `position`
  (`offset`, `line`, `column`; 1-based line and column, UTF-16 code units).
  - Codes: `SQL_SYNTAX` for a parse error; `QUERY_NOT_ALLOWED` otherwise.
  - Reasons: `empty`, `multiple`, `not_select`, `select_into`, `locking`, `modifying_cte`,
    `catalog`, `unknown_relation`, `function`, `parameter`.
- **FR-012**: The gate uses a SchemaForge-owned binding to the BSD-licensed libpg_query
  (PostgreSQL 17 grammar). No GPL-licensed parser is part of any image.
- **FR-013**: A query of up to 100 KB is analysed in under 250 ms (p95) in the engine image.

**Execution (worker)**

- **FR-020**: Each query runs as the session's read-only role, in a read-only transaction, as one
  server-side cursor sent as a single statement over the extended protocol. It is fetched in
  batches until the row or byte limit, and always rolled back.
- **FR-021**: Per query: a 30 s timeout, 10,000 rows, 5 MB of result text, 16 MB `work_mem`, 64 MB
  of temporary files, and a 5 s idle-in-transaction limit. An external watchdog cancels the query
  at the timeout and ends its connection 2 s later. The read-only role can't raise any of these.
- **FR-022**: The read-only role has:
  - SELECT on the session's tables only;
  - no CREATE, TEMP, sequence or function rights beyond PUBLIC's;
  - `CONNECTION LIMIT` equal to the per-user concurrency (2);
  - CONNECT on its own database only.

  It can't connect to another session's database or to any system database.
- **FR-023**: Results carry columns (name, PostgreSQL type name), rows (values as PostgreSQL text
  or null), row count, `truncated` (`rows`, `bytes` or absent) and elapsed ms.
- **FR-024**: Errors:
  - 504 `QUERY_TIMEOUT`;
  - 422 `QUERY_RESOURCE_LIMIT` (temp-file or other resource limit);
  - 400 `QUERY_ERROR` (any other database error), with PostgreSQL's message after the sandbox's
    sanitiser and the orchestrator's second scan;
  - 409 `QUERY_CANCELLED` (the user cancelled it);
  - 410 `WORKSHEET_SESSION_ENDED`.
- **FR-025**: While a query runs, the user can cancel it. The worker cancels the backend as the
  watchdog does. A cancelled query counts against the hourly quota.

**Limits and fair sharing**

- **FR-030**: Per user: 60 queries per hour (429 `WORKSHEET_QUERY_QUOTA`) and 2 running at once
  (429 `WORKSHEET_BUSY`), both with `Retry-After`. Refused queries (FR-011) don't count against the
  hourly quota. The gateway also rate-limits per client.
- **FR-031**: Per worker: at most 4 worksheet queries run at once. A query beyond that is refused
  at once with 503 `WORKSHEET_CAPACITY` and `Retry-After: 2`; it is not queued, and doesn't count
  against the hourly quota.
- **FR-032**: Every limit in FR-021, FR-030 and FR-031 is a setting with these defaults: timeout
  30 s, 10,000 rows, 5 MB, 60 queries per user per hour, 2 per user at once, 4 per worker at once.
- **FR-033**: Logs, traces and metrics never contain a query's SQL text or result values. They
  record only:
  - the query's length and SHA-256 fingerprint;
  - the outcome code, row count and truncation;
  - the duration.

**Isolation (sandbox-db)**

- **FR-040**: Worksheet databases are cloned from a template in which PUBLIC can't read the
  catalog views and functions that reveal other databases, roles, sessions, locks or settings.
  From a worksheet query, no other session's database name, role name or query text is visible.
- **FR-041**: Client authentication lets a read-only role reach only worksheet session databases.
  The CONNECT privilege decides which one.

**Worksheet UI**

- **FR-050**: The editor's **SQL Worksheet…** command (sandbox menu and command palette) opens the
  worksheet for a saved server project. It starts a session and shows its status, when it ends,
  the session's tables, and **End session**.
- **FR-051**: The SQL editor offers SQL highlighting, completion of keywords, tables and columns,
  and Ctrl+Enter / ⌘+Enter to run. It works under the unchanged Content-Security-Policy. The
  editor code loads only when the worksheet opens.
- **FR-052**: The results grid shows the columns with their types, the rows, the row count, the
  elapsed time and any truncation notice. A refusal marks its position in the editor and shows the
  reason.
- **FR-053**: Closing the worksheet ends the session. Leaving the page tries to end it too.
  While a query runs, **Run** becomes **Cancel**.
- **FR-054**: Everything is reachable and usable by keyboard, including leaving the editor
  (Escape, then Tab). The editor is a labelled textbox. Results and errors are announced politely,
  and every state passes axe (WCAG 2.2 AA).
- **FR-055**: The SQL text is kept in memory per project for the page's lifetime, so closing and
  reopening the worksheet keeps it. It is not saved to the server or to browser storage.

**Governance**

- **FR-060**: A new ADR records:
  - that the sandbox accepts user-typed read-only queries (Constitution IV.6), and why the
    database is the boundary;
  - the read-only role and the hardened template;
  - the client-authentication change;
  - the single-statement cursor executor and the watchdog as the time limit;
  - what can't be revoked;
  - the libpg_query binding replacing a GPL parser.

  ADR-0012's list of what the sandbox accepts points to it.

### Key Entities

- **Worksheet session**: id, owner, project, revision, worker, createdAt, expiresAt, endedAt,
  endReason (`closed`, `expired`), tables (name, columns).
- **Worksheet query**: SQL text (up to 100 KB). Its answer is either a result (columns, rows, row
  count, truncated, elapsed ms) or an error (code, message, reason?, position?).
- **Worksheet limits**: timeout, max rows, max bytes, queries per user per hour, concurrent per
  user, concurrent per worker.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A worksheet session for a 10-table model with 100 rows starts in under 5 s on the
  local stack.
- **SC-002**: A simple SELECT on a sample table shows its results in under 1 s (p95) on the local
  stack.
- **SC-003**: All 110 queries of the Phase 0 corpus are classified correctly, with the expected
  reason and position.
- **SC-004**: Each of the Phase 0 containment probes passes against the worker's own provisioning
  and executor in the integration suite. Each probe has its positive control.
- **SC-005**: No worksheet database or read-only role outlives its session by more than 2 minutes.
- **SC-006**: The worksheet passes axe with zero violations in each state (starting, ready,
  results, refused, ended), with zero CSP violations, and every control is reachable by keyboard.

## Assumptions

- Local, trusted use only, as for the sandbox (ADR-0012). A production deployment needs the
  microVM isolation that ADR-0012 already requires.
- Worksheet sessions live in the worker's memory, like API sessions. A worker restart ends its
  sessions, and calls are routed to the worker that holds the session.
- Sessions are separate from Try API sessions. A user can have one of each at the same time; the
  worksheet's data can't be changed, so it always shows the revision's sample rows.
- Out of scope for v1: SQL formatting, query history, saving queries, exporting results,
  `EXPLAIN`, and queries against real databases.
