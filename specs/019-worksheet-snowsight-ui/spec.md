# Feature Specification: Full-page SQL Worksheet

**Feature Branch**: `019-worksheet-snowsight-ui`

**Created**: 2026-12-29

**Status**: Draft

**Input**: User description: "Redesign the SQL Worksheet UI in a Snowsight-like style, using
SchemaForge's own design tokens and branding (no third-party logos or names). Frontend only; the
worksheet API, the security gate and the limits stay unchanged. A full-page worksheet route with
resizable panes; an object explorer; worksheet tabs; a statement-aware editor; Results / Query
details / History. Keep CSP, keyboard access and WCAG 2.2 AA. Update the worksheet e2e specs."

## Context

Feature 018 shipped the read-only SQL Worksheet as a dialog: one editor, Run/Cancel and a plain
results table. This feature turns it into a full-page workspace for exploring a saved revision. The
worksheet session (start, run, cancel, end), the parser gate, the read-only database role and the
limits (30 s, 10,000 rows, 5 MB, 60 queries/hour, 2 concurrent) are unchanged. All new behaviour is
in the browser and works only on data the browser already received.

## Clarifications

### Session 2026-12-29

- Q: What is the worksheet's address? → A: **`/projects/{id}/worksheet`** (recommended). It is a
  child of the project route, so the browser Back button returns to the editor, the dashboard can
  link straight to it, and leaving it ends the worksheet session as closing the dialog did.
- Q: Where do PK and FK icons come from, given the session lists only table and column names and
  types? → A: **From the saved revision's document already loaded for the project**
  (recommended). The session's tables stay the source of names and types; keys are matched by
  table and column name. No API change.
- Q: How long are worksheet tabs and history kept? → A: **In memory for the page's lifetime, per
  project** (recommended), as feature 018 kept the SQL text (FR-055). Not on the server, not in
  browser storage. History keeps the last 50 runs per project.
- Q: Which statement does Run pick with no selection? → A: **The statement that contains the
  cursor, split on semicolons outside strings, comments and quoted identifiers**
  (recommended); a cursor between statements picks the previous one. The gutter marker runs that
  statement.
- Q: Does a worksheet that ends keep its tabs? → A: **Yes** (recommended). Ending or losing the
  session keeps tabs, SQL and history; "Start a new session" resumes with them.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Work in a full-page worksheet (Priority: P1)

A modeler opens File → SQL Worksheet (or "SQL Worksheet" on a dashboard project card) and lands on
a full-page worksheet for the schema: an object explorer on the left, worksheet tabs and the editor
in the middle, results below. They type two statements, put the cursor in the second and press
Ctrl/Cmd+Enter; only that statement runs and the results appear in a grid with a status bar.

**Why this priority**: It replaces the dialog; everything else hangs off this layout.

**Independent Test**: Open the worksheet from the File menu, run the statement at the cursor, see
the grid, the status chip, row count and duration; go Back to the editor and see the session end.

**Acceptance Scenarios**:

1. **Given** a saved server project, **When** the user picks File → SQL Worksheet, **Then** the
   worksheet page opens at `/projects/{id}/worksheet`, a session starts, and the header shows the
   schema name and revision.
2. **Given** two statements and the cursor in the second, **When** the user presses Ctrl/Cmd+Enter,
   **Then** only the second statement is sent and the current statement is highlighted.
3. **Given** a selection, **When** the user presses Run, **Then** exactly the selected text is sent.
4. **Given** a running query, **Then** Run becomes Cancel, and Cancel stops it.
5. **Given** the user drags a pane divider (or focuses it and presses arrow keys), **Then** the
   panes resize.
6. **Given** the user leaves the worksheet page, **Then** the worksheet session ends.

---

### User Story 2 - Explore objects and manage tabs (Priority: P2)

The explorer lists the schema, its tables and their columns with type and PK/FK icons, with a
search box. Clicking a name inserts it at the cursor; double-clicking a table inserts
`SELECT * FROM <table> LIMIT 100`. The user opens a second worksheet tab, renames it, and closes the
first.

**Independent Test**: Search for a column, insert it by click, insert a table query by double-click,
add/rename/close tabs and see each tab keep its own SQL and results.

**Acceptance Scenarios**:

1. **Given** the explorer, **When** the user types in search, **Then** only tables or columns whose
   names match are shown, with their parents.
2. **Given** a table node, **When** double-clicked (keyboard: Shift+Enter on the focused node; Enter
   inserts the name), **Then** `SELECT * FROM <table> LIMIT 100;` is inserted.
3. **Given** several tabs, **When** the user switches tabs, **Then** each shows its own SQL and last
   result; closing the last tab leaves one empty tab.

---

### User Story 3 - Read results, details and history (Priority: P3)

The user sorts the loaded rows by a column, copies a cell or a row, opens a column's stats (nulls,
distinct, min/max of the loaded rows), downloads the rows as CSV, opens Query details (SQL, timings,
row count, limits, error and position) and reopens an earlier query from History in a new tab.

**Independent Test**: Run a query; sort, copy, open stats, download CSV; read Query details; click a
History entry and see it open in a new tab.

**Acceptance Scenarios**:

1. **Given** results, **When** a column header is activated, **Then** the loaded rows sort
   ascending, then descending, then back to the server order; `aria-sort` reflects it.
2. **Given** a truncated result, **Then** the status bar shows a "Truncated" badge with the reason.
3. **Given** a refusal, **Then** the status chip shows the failure, the error shows its position in
   Results and in Query details, and the editor marks it.
4. **Given** History entries, **When** one is activated, **Then** a new tab opens with its SQL.

### Edge Cases

- No tables in the revision: the explorer says so; queries still run.
- Session fails to start or has ended: a page-level state with the reason and "Start a new session";
  tabs and SQL are kept.
- A non-server or unsaved project: the worksheet route explains it needs a saved schema and links
  back to the editor.
- Empty SQL or an empty selection of whitespace: "Type a query to run." without a request.
- A result with zero rows: the grid shows column headers and "No rows."
- Clipboard denied: an announcement says the copy failed.
- Narrow screens (< 768 px): the explorer collapses behind a toggle and panes stack vertically.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The worksheet MUST be a full page at `/projects/{id}/worksheet`, opened from File →
  SQL Worksheet and from the dashboard's project card; the dialog is removed.
- **FR-002**: The page MUST use SchemaForge's design tokens and branding only; no third-party logos
  or product names.
- **FR-003**: The explorer, editor and bottom panel MUST be separated by resizable dividers usable
  with pointer and keyboard (arrow keys), exposed as separators with values.
- **FR-004**: The explorer MUST show schema → tables → columns with type and PK/FK icons (with text
  alternatives), a search box, click-to-insert names (Enter) and double-click-to-insert
  `SELECT * FROM <table> LIMIT 100;` (Shift+Enter).
- **FR-005**: Worksheet tabs MUST support new, rename, close and switch; several per project, kept
  in memory for the page's lifetime; each keeps its own SQL, result, error and details.
- **FR-006**: Run MUST send the selection if any, else the statement at the cursor; Ctrl/Cmd+Enter
  does the same; Cancel stops a running query. One query at a time per page.
- **FR-007**: The editor MUST show line numbers, a run marker in the gutter on each statement's
  first line (activating it runs that statement) and highlight the current statement.
- **FR-008**: The bottom panel MUST have tabs Results, Query details and History.
- **FR-009**: Results MUST show a grid with a type icon per column, client-side sort of the loaded
  rows, copy cell and copy row (tab-separated), NULL distinct from the text 'NULL', and a column
  stats panel with nulls, distinct, min and max of the loaded rows.
- **FR-010**: A status bar MUST show a status chip (Running, Succeeded, Failed, Cancelled), row
  count, duration, a Truncated badge when truncated, and Download CSV of the loaded rows.
- **FR-011**: Query details MUST show the SQL sent, start time, duration, row count, the limits
  applied, and any error with code, line and column.
- **FR-012**: History MUST list the page's runs (newest first, at most 50 per project) with status,
  time and SQL preview; activating one opens it in a new tab.
- **FR-013**: Loading, empty and error states MUST be shown for the session, editor, explorer and
  results.
- **FR-014**: The page MUST keep the production CSP with zero violations, be fully keyboard
  operable, announce results and errors politely, and meet WCAG 2.2 AA (axe clean).
- **FR-015**: The worksheet API, the gate and the limits MUST NOT change.

### Key Entities

- **Worksheet tab**: id, title, SQL, last result or error, last query details.
- **History entry**: id, SQL, start time, duration, status, row count, error code.
- **Explorer node**: table or column with name, type, PK and FK flags.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A user can open the worksheet and see results of a table query in under 3 actions
  (open, double-click table, Ctrl/Cmd+Enter).
- **SC-002**: With several statements in one tab, the statement under the cursor is the only one
  run in 100% of the e2e cases.
- **SC-003**: Zero axe violations and zero CSP violations in every worksheet e2e state.
- **SC-004**: Every action (run, cancel, tabs, explorer insert, sort, copy, stats, CSV, history) is
  reachable by keyboard alone.

## Assumptions

- Stats, sort and CSV use only the rows already in the browser (at most 10,000 by the limits); the
  grid renders the first 1,000 rows as today.
- Copy uses the async Clipboard API; CSV is built in memory and downloaded via a blob URL (allowed
  by the CSP).
- Durations come from the result's `elapsedMs`; start time is the browser's clock.
- The session's lifetime and the 15-minute expiry stay as in feature 018.
