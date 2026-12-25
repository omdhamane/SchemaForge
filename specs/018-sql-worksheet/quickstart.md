# Quickstart: Read-only SQL Worksheet

## Use it

1. Start the stack (`docker compose up --build -d --wait`) and sign in.
2. Open a saved server project. In the editor's **File** menu, or the command palette, choose
   **SQL Worksheet…**.
3. The worksheet starts a session from the saved revision: a temporary sandbox database with the
   schema and its rows. It lists the tables, and says when the session ends (15 minutes at most).
4. Type a query, for example `SELECT * FROM person ORDER BY id LIMIT 20`, then press
   **Ctrl+Enter** (⌘+Enter) or **Run**.
   - Completion offers keywords, tables and columns.
   - **Tab** indents. To leave the editor by keyboard, press **Escape**, then **Tab**.
5. The results show each column's PostgreSQL type, the rows (NULL in italics), the row count and
   the time. Results stop at 10,000 rows or 5 MB, and a notice says which limit stopped them.
6. While a query runs, **Run** becomes **Cancel**.
7. **End session**, closing the dialog, or leaving the page ends the session. Its database and
   both roles are dropped. The SQL text stays in the page's memory for this project until you
   reload.

## What is refused

Only one `SELECT`, `VALUES` or `TABLE` statement over the session's tables can run. The schema
engine refuses anything else before the database is contacted. The refusal comes back as 422
`QUERY_NOT_ALLOWED` or `SQL_SYNTAX`, with a reason and a position, and the editor underlines the
position. Reasons: `empty`, `multiple`, `not_select`, `select_into`, `locking`, `modifying_cte`,
`catalog`, `unknown_relation`, `function`, `parameter`.

Even an allowed query only ever runs as a read-only role, in a read-only transaction.

## Limits (all settings)

| Setting | Default | Where |
| --- | --- | --- |
| `SF_SANDBOX_WORKSHEET_TIMEOUT_MS` | 30000 (at most 30000) | orchestrator |
| `SF_SANDBOX_WORKSHEET_MAX_ROWS` | 10000 | orchestrator |
| `SF_SANDBOX_WORKSHEET_MAX_BYTES` | 5242880 | orchestrator |
| `SF_SANDBOX_WORKSHEET_HOURLY_QUERIES` | 60 per user | orchestrator |
| `SF_SANDBOX_WORKSHEET_CONCURRENT_PER_USER` | 2 | orchestrator |
| `SF_SANDBOX_WORKSHEET_CONCURRENT_PER_WORKER` | 4 | orchestrator and worker |
| `SF_SANDBOX_WORKSHEET_ACTIVE_PER_USER`, `SF_SANDBOX_WORKSHEET_HOURLY_SESSIONS` | 1, 10 | orchestrator |
| `SF_SANDBOX_WORKSHEET_LIFETIME_SECONDS` | 900 (at most 900) | orchestrator |
| `SF_SANDBOX_WORKSHEET_RATE_LIMIT_PER_MINUTE` | 120 per client | gateway |

The worker gets the timeout, rows, bytes and per-user concurrency with each session start. The
read-only role's `work_mem` (16 MB), `temp_file_limit` (64 MB) and idle-in-transaction limit
(5 s) are fixed.

## Check it

- Engine: `uv run pytest` in `services/schema-engine`. The `pg_query` tests need
  `SF_PG_QUERY_LIB`; CI builds the library and sets `SF_REQUIRE_PG_QUERY=1`, so they can't be
  skipped there.
- Worker containment: `dotnet test --project tests/SandboxWorker.IntegrationTests` in
  `services/sandbox-worker` (Docker; `WorksheetContainmentTests`).
- Orchestrator and gateway: their unit tests; `pnpm --filter api-gateway test`.
- Web: `pnpm --filter web test`, and `pnpm --filter web e2e -- tests/e2e/ui-sql-worksheet.spec.ts`.
- Stack: `node infra/compose/verify-isolation.mjs` (B against A's worksheet session) and
  `node infra/compose/verify-sandbox.mjs` (W1: the worksheet journey and no leftovers).
