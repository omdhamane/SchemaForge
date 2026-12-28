> **Removed 2026-12-29 (owner decision).** Try API was taken out of the platform; see
> [ADR-0019](../../docs/adr/0019-remove-try-api.md).

# Feature Specification: Try API

**Feature Branch**: `013-try-api`

**Created**: 2026-12-20

**Status**: Draft

**Input**: User description: "Try API. From a saved schema, a signed-in user starts an API session in the sandbox: a fresh database with the schema and its sample rows, kept up to 15 minutes, then torn down (also on close or expiry). SchemaForge generates REST endpoints per table (list with filters/sort/paging, get by primary key, create, update, delete) plus a downloadable OpenAPI 3.1 file, and shows a playground in the editor (pick endpoint, fill params/JSON, Send, see status, JSON and time). Requests go gateway → orchestrator → worker; a SchemaForge-owned API runner on the sandbox network turns each request into parameterized SQL only (no user SQL or code). Limits: per-request timeout, request/response size and row caps, per-user session and request quotas, no network. Update ADR-0012 for session lifetime. Out of scope: auth on the generated API, custom endpoints, user code, real databases. Keep CSP, keyboard access and WCAG 2.2 AA."

## Context

What this feature builds on:

- **The sandbox** (feature 005, ADR-0012, ADR-0013). The editor sends only a revision number. The
  orchestrator loads that revision from project-service, and the engine generates the script. A
  worker runs the script in a disposable PostgreSQL database (its own database and role,
  `CONNECTION LIMIT 1`, on the internal `sandbox` network with no egress), returns the catalog it
  created, and drops the database. Constitution IV.6 and ADR-0012 decision 4: the sandbox accepts
  only engine-generated SQL until an ADR expands it.
- **Rows in the model** (features 010 and 011, ADR-0016). Generate SQL adds escaped INSERTs for the
  model's rows, so a script creates the schema *and* its sample rows.
- **Messaging.** Orchestrator and worker talk only over RabbitMQ. The broker verifies the sender
  (AMQP user-id), and every message has a JSON Schema in `packages/contracts/asyncapi`.

## Clarifications

### Session 2026-12-20

- Q: Where does the API runner run: a new container, or inside the existing sandbox worker? → A:
  Inside **sandbox-worker**, as a separate module (recommended). The worker is already on the
  `sandbox` network with no egress, already holds the sandbox-db credentials, and already passes
  the containment suite. A new container would add a network member and credentials without
  adding isolation. The runner takes only structured requests (method, table, key, filters, JSON
  body) and builds SQL from the session's own catalog. All values are bound parameters.
- Q: Is the 15-minute lifetime measured from the start, or from the last request? → A: **From the
  start, absolute** (recommended). It is easy to explain ("ends at 14:32"), and a busy client can't
  keep a sandbox database alive forever. One active session per user: a second start is refused
  until the user ends the first one, or it expires.
- Q: How does a session start: asynchronously with polling (like runs), or synchronously? → A:
  **Synchronously** (recommended). The request waits for the worker's answer, up to 30 s (the
  script deadline), and returns 201 with the endpoints. Creating a database and running the script
  takes seconds, and one round trip keeps the playground simple.
- Q: What are the default limits? → A: (recommended) 5 s per request, 64 KB per request body,
  256 KB per response (a list stops early and says `truncated`), 100 rows per page (default 25),
  offset at most 10,000. One active session per user, 10 sessions per hour per user, 120 requests
  per minute per user.
- Q: How are filters written in the query string? → A: `column=value` (equals) or
  `column.op=value` with `op` in `eq, ne, gt, gte, lt, lte, like, ilike, null` (`null=true|false`);
  `sort=col,-col2`; `limit`, `offset` (recommended: readable in a URL, no brackets to escape, and
  maps one-to-one to parameterized predicates). Unknown columns or operators get 400.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Start an API session and call an endpoint (Priority: P1)

A signed-in user with a saved project opens **Try API** in the editor. SchemaForge starts a
session: a fresh database with the schema and its sample rows. The playground lists one group of
endpoints per table. The user picks `GET /customer`, presses **Send**, and sees `200`, the rows as
JSON, and how long the request took.

**Why this priority**: This is the feature: seeing the schema behave as an API.

**Independent Test**: Open Try API on a project with rows; the session starts; Send on a list
endpoint shows status 200, a JSON body with the sample rows, and a time in milliseconds.

**Acceptance Scenarios**:

1. **Given** a saved project with tables and rows, **When** the user opens Try API, **Then** a
   session starts, and the playground shows the endpoints of every table and when the session ends.
2. **Given** a ready session, **When** the user sends `GET /{table}`, **Then** status 200 and
   `{ items, limit, offset, hasMore }` with the table's rows are shown, with the time taken.
3. **Given** a ready session, **When** the user sends `GET /{table}/{key}` for an existing primary
   key, **Then** 200 and that row are shown. For a key that doesn't exist, 404 `ROW_NOT_FOUND`.
4. **Given** a project whose model is invalid, **When** the user opens Try API, **Then** no session
   starts, and the refusal explains it (`MODEL_INVALID`) as the sandbox does.

---

### User Story 2 - Create, update and delete rows (Priority: P1)

The user sends `POST /{table}` with a JSON body, then `PATCH /{table}/{key}`, then
`DELETE /{table}/{key}`, and sees the stored row (201, 200) and 204. A body that breaks a
constraint answers 409 with PostgreSQL's message.

**Independent Test**: POST a new row (201 with the row, defaults filled in), PATCH one column
(200), DELETE it (204), GET it (404). POST a duplicate key: 409 `CONSTRAINT_VIOLATION`.

**Acceptance Scenarios**:

1. **Given** a ready session, **When** the user POSTs a valid JSON object, **Then** 201 and the
   stored row (including defaults and identity values) are shown.
2. **Given** a ready session, **When** the user PATCHes some columns of an existing row, **Then**
   200 and the updated row are shown. A missing row answers 404.
3. **Given** a ready session, **When** the user DELETEs an existing row, **Then** 204. A missing
   row answers 404.
4. **Given** a ready session, **When** a body names an unknown column, is not a JSON object, or
   holds a value PostgreSQL can't convert, **Then** 400 with a message naming the problem.
5. **Given** a ready session, **When** a write breaks a primary key, unique, foreign key, NOT NULL
   or check constraint, **Then** 409 `CONSTRAINT_VIOLATION` with the constraint's message.

---

### User Story 3 - Filter, sort and page lists (Priority: P2)

The user adds `name.like=A%`, `sort=-id` and `limit=10` to a list request and gets matching rows
in that order, ten at a time. `hasMore` tells them there is a next page.

**Acceptance Scenarios**:

1. **Given** a ready session, **When** the user filters with `column=value` or `column.op=value`,
   **Then** only matching rows are returned. Comparisons use the column's PostgreSQL type, so
   `id.gt=9` compares numbers.
2. **Given** a ready session, **When** the user sorts with `sort=a,-b`, **Then** rows are ordered
   by `a` ascending, then `b` descending. Without `sort`, rows are ordered by the primary key.
3. **Given** a ready session, **When** `limit` is above 100, `offset` above 10,000, or a filter
   names an unknown column or operator, **Then** 400 `INVALID_QUERY`.

---

### User Story 4 - Download the OpenAPI file (Priority: P2)

The user downloads an OpenAPI 3.1 file that describes the session's endpoints. It names every
table's paths, parameters, request bodies and responses, and the session's base URL.

**Acceptance Scenarios**:

1. **Given** a ready session, **When** the user chooses **Download OpenAPI**, **Then** a file
   `<project>-openapi.json` is saved. It is valid OpenAPI 3.1, with five operations per table that
   has a primary key, and two (list, create) per table without one.

---

### User Story 5 - The session ends and is cleaned up (Priority: P1)

The playground shows when the session ends. When the user closes the playground, chooses **End
session**, or 15 minutes pass, the database is dropped. Later requests answer 410
`API_SESSION_ENDED`.

**Acceptance Scenarios**:

1. **Given** a ready session, **When** the user closes the playground or chooses End session,
   **Then** the session ends and its database and role are dropped.
2. **Given** a ready session, **When** 15 minutes have passed since it started, **Then** it ends
   by itself (the worker drops the database even if the orchestrator is unreachable), and the
   playground says so.
3. **Given** a user with an active session, **When** they start another one, **Then** 429
   `API_SESSION_QUOTA` explains that a session is already running. The same code is returned
   after 10 sessions in an hour, with `Retry-After`.
4. **Given** a user who sent 120 requests in a minute, **When** they send another, **Then** 429
   `API_REQUEST_QUOTA` with `Retry-After`.

### Edge Cases

- A table without a primary key gets only list and create. Get, update and delete answer 405
  `NO_PRIMARY_KEY`.
- A composite primary key is written in the path as the key values in key order, separated by
  commas (`/order_line/7,2`). A key with the wrong number of parts answers 400.
- A request body over 64 KB answers 413 `REQUEST_TOO_LARGE`, at the gateway and again at the
  orchestrator.
- A list whose rows exceed 256 KB stops at the last row that fits and says `"truncated": true`.
  A single row over 256 KB answers 422 `RESPONSE_TOO_LARGE`.
- A request that takes more than 5 s is cancelled by PostgreSQL. The answer is 504 `API_TIMEOUT`.
- A session whose worker restarted is gone: requests answer 410, and the worker's startup sweep
  drops the database.
- Another user's session, or an unknown session ID, answers 404 `API_SESSION_NOT_FOUND`, in the
  same way.
- Values in answers are PostgreSQL's JSON forms (`row_to_json`): numbers, booleans, strings,
  `null`, and JSON for json/jsonb columns.
- A text value containing SQL is stored and returned as text. Nothing in a request becomes SQL
  syntax.

## Requirements *(mandatory)*

### Functional Requirements

**Sessions**

- **FR-001**: A signed-in user can start an API session for a revision of their own project
  (the latest when none is given). The request carries only `{ "revision": n | null }`.
- **FR-002**: Starting a session creates a fresh sandbox database and role, runs the engine's
  script for that revision (schema and rows) under the sandbox's 30 s deadline and 256 MB size
  limit, reads the catalog, and returns the session with its tables and endpoints.
- **FR-003**: A session lasts at most **15 minutes from its start**. It ends earlier when the user
  ends it, or closes the playground. When it ends, its database and role are dropped.
- **FR-004**: The worker ends its own sessions at expiry, even without a message from the
  orchestrator. The orchestrator also ends expired sessions it knows about. The worker's sweeper
  drops session databases that no live session holds.
- **FR-005**: A session belongs to the user who started it. Every other caller gets 404, the same
  answer as for an unknown ID.
- **FR-006**: Limits per user: one active session, 10 sessions started per hour. Refusals are 429
  `API_SESSION_QUOTA` with `Retry-After`.

**Generated REST API**

- **FR-010**: For every table the session offers `GET /{table}` (list) and `POST /{table}`
  (create). For a table with a primary key it also offers `GET`, `PATCH` and `DELETE
  /{table}/{key}`. The paths are under `/api/v1/projects/{projectId}/api-sessions/{sessionId}/rest`.
- **FR-011**: A list takes filters (`column=value`, `column.op=value` with `eq, ne, gt, gte, lt,
  lte, like, ilike, null`), `sort` (`col` or `-col`, comma-separated), `limit` (1 – 100, default
  25) and `offset` (0 – 10,000). It answers `{ items, limit, offset, hasMore }`, plus
  `truncated: true` when the size cap stopped it.
- **FR-012**: Create takes a JSON object of column values (omitted columns get their defaults)
  and answers 201 with the stored row. Update takes a non-empty object and answers 200 with the
  row. Delete answers 204. A missing row answers 404 `ROW_NOT_FOUND`.
- **FR-013**: The API runner turns each request into **parameterized SQL only**. Identifiers come
  from the session's catalog and are quoted. Every value, filter operand, key, limit and offset is
  a bound parameter. Values are converted by PostgreSQL to the column's type. No request text is
  ever SQL syntax. Nothing accepts SQL, code or expressions.
- **FR-014**: Errors use the Error envelope `{ code, message, correlationId }`: 400
  `INVALID_QUERY`, `INVALID_BODY`, `UNKNOWN_COLUMN`, `INVALID_VALUE`, `INVALID_KEY`; 404
  `TABLE_NOT_FOUND`, `ROW_NOT_FOUND`; 405 `NO_PRIMARY_KEY`; 409 `CONSTRAINT_VIOLATION`; 413
  `REQUEST_TOO_LARGE`; 422 `RESPONSE_TOO_LARGE`; 429 `API_REQUEST_QUOTA`; 504 `API_TIMEOUT`; 410
  `API_SESSION_ENDED`; 500 `API_ERROR` for any other database error. PostgreSQL messages pass the sandbox's sanitizer and the orchestrator's
  second scan.

**Limits**

- **FR-020**: Per request: 5 s statement timeout, 64 KB body, 256 KB response, 100 rows.
- **FR-021**: Per user: 120 API requests per minute (429 `API_REQUEST_QUOTA` with `Retry-After`).
  The gateway also rate-limits per client.
- **FR-022**: The runner has no network beyond sandbox-db (the worker's existing containment).
  Sessions run as their own role with `CONNECTION LIMIT 1`, like runs.

**OpenAPI**

- **FR-030**: `GET …/api-sessions/{sessionId}/openapi.json` returns an OpenAPI **3.1** document
  for the session: one server (the session's base path), the paths and operations of FR-010, query
  parameters, a schema per table from its columns, request bodies, and the error responses.
  It is served as an attachment.

**Playground**

- **FR-040**: The editor's **Try API…** command (sandbox menu and command palette) opens the
  playground for a saved server project. It starts a session and shows its status, the time it
  ends, and **End session** and **Download OpenAPI**.
- **FR-041**: The playground has an endpoint picker (method and path per table), a key field when
  the path has `{key}`, a query string field for lists, and a JSON body editor for create and
  update. **Send** (or Ctrl+Enter) sends it. The response shows status, time in ms, and the
  formatted JSON body.
- **FR-042**: Closing the playground ends the session. Leaving the page tries to end it too.
- **FR-043**: Everything is reachable and usable by keyboard, has visible labels, announces the
  response status politely, and passes axe (WCAG 2.2 AA). No CSP change.

**Governance**

- **FR-050**: ADR-0012 records the session lifetime and teardown. A new ADR records that the
  sandbox now also accepts structured API requests, mapped to parameterized SQL by a
  SchemaForge-owned runner (Constitution IV.6).

### Key Entities

- **API session**: id, owner, project, revision, worker, createdAt, expiresAt, endedAt, endReason
  (`closed`, `expired`), and the tables.
- **API table**: name, path, columns (name, PostgreSQL type, nullable, generated, primary key),
  and primary key columns.
- **API call**: method, table, key (parts), query (name/value pairs), body (JSON text). Its answer
  is status, JSON body and elapsed ms.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A session for a 10-table model with 100 rows starts in under 5 s on the local stack.
- **SC-002**: A list or get request answers in under 300 ms (p95) on the local stack.
- **SC-003**: 100% of runner SQL is parameterized: the unit tests prove that hostile input (quotes,
  `;`, comments, `$1`, identifiers with quotes) appears only in parameters, never in SQL text.
- **SC-004**: No session database outlives its session by more than 2 minutes (worker reaper
  every 15 s; sweeper every 60 s).
- **SC-005**: The playground passes axe with zero violations in each state (starting, ready,
  response, ended), and every control is reachable by keyboard.

## Assumptions

- Local, trusted use only, as for the sandbox (ADR-0012). A production deployment needs the
  microVM isolation that ADR-0012 already requires.
- Sessions live in the worker's memory. A worker restart ends its sessions. Calls are routed to
  the worker that holds the session.
- Tables in the `public` schema use their name as the path. Tables in other schemas use
  `schema.table`.
- The generated API has no auth of its own. It is reached only through the gateway, as the
  signed-in user (out of scope: auth on the generated API).
