# Feature Specification: Import SQL reads INSERT rows

**Feature Branch**: `014-import-inserts`

**Created**: 2026-12-23

**Status**: Draft

**Input**: User description: "Import SQL also reads INSERT statements as table rows. Support INSERT INTO table [(columns)] VALUES (...), (...); for tables created in the same script or already in the open schema when importing into it. Values: numbers, quoted strings ('' escapes), true/false, NULL, DEFAULT (left to the database); a column list may be omitted (then table column order). Rows go through the existing data checks (type, length/precision, NOT NULL, PK/unique, FK to existing rows). Invalid rows are reported with line numbers and the reason, never silently dropped. Max 1,000 rows per table as in the data editor. Skip and report INSERT ... SELECT, ON CONFLICT, RETURNING and function calls in values. The review screen shows row counts per table. Works for PostgreSQL and T-SQL (N'...' strings, GO). Engine parses only, never executes. Add fixtures, e.g. samples/shop-test/shop-schema.sql plus shop-seed.sql importing all 200 rows."

## Context

- **Import SQL** (features 007, 012): the engine reads a PostgreSQL or SQL Server script as text
  and returns a model plus a report (every statement it doesn't import, with its line). The editor
  shows a review step, then opens the model locally or saves it as a new project. Until now every
  `INSERT` was reported as skipped (SF-I001).
- **Rows in the model** (features 010, 011): rows live in the model's `data` section, at most
  1,000 per table. Data checks SF-V100 – SF-V108 (NOT NULL, type, length/precision, PK/unique,
  FK to existing rows, unknown table/column) run in the editor and in the engine with the same
  results. A cell not set means "the default applies".

## Clarifications

### Session 2026-12-23

- Q: Where are rows matched to tables and checked: in the engine or in the editor? → A: **The
  engine parses, the editor matches and checks** (recommended). The engine returns each INSERT's
  table name, column names and literal values with line numbers. The editor matches them to the
  imported model or to the open schema (which only the editor has) and runs its data checks, the
  same rules the data editor uses. Nothing is sent to a database.
- Q: What happens to a row that fails a data check (bad type, too long, duplicate key, missing
  parent)? → A: **It is imported and listed** (recommended). The review lists it as an error with
  its line and the check's reason, and after import the data editor flags it like any other
  invalid row, so nothing is lost and the user fixes it where the checks live. A row that can't be
  placed at all (unknown table or column, wrong number of values, over 1,000 rows) is not imported
  and is listed with its line and reason.
- Q: When does an import add rows to the open schema instead of creating a new schema? → A: **When
  the script creates no table and a schema with tables is open in the editor** (recommended). A
  script with CREATE TABLE creates a new model or project as before, and its INSERTs fill only its
  own tables. An INSERT-only script adds its rows to the open schema in one undoable step.
- Q: Are rows added to the open schema appended or do they replace existing rows? → A: **Appended**
  (recommended; replacing is destructive). The 1,000-row limit counts the rows already there, and
  key and FK checks see them.
- Q: SQL Server has no `true`/`false` literals; how are `bit` values read? → A: **1 and 0 become
  true and false for boolean columns** (recommended), so SQL Server seed scripts import cleanly.

## User Scenarios & Testing

### User Story 1 – Import a schema with its rows (Priority: P1)

A user imports a script that creates tables and inserts rows. The review shows the tables and how
many rows each will get; after confirming, the model opens with its rows.

**Acceptance Scenarios**

1. Given `shop-schema.sql` followed by `shop-seed.sql`, When the user reads it, Then the review
   shows 8 tables and 200 rows (per table: category 8, customer 15, address 20, product 23, orders
   30, order_item 68, payment 16, review 20), and the report has no items.
2. Given an INSERT without a column list, When it is read, Then its values fill the table's
   columns in order.
3. Given `DEFAULT` or an omitted column, When imported, Then that cell is not set (its default
   applies); `NULL` sets NULL.

### User Story 2 – Rows that don't fit are reported (Priority: P1)

**Acceptance Scenarios**

1. Given a row with a value too long for its column, When read, Then the review lists it under
   "Imported with problems" with the INSERT's line and "Longer than N characters", and the row is imported.
2. Given a row whose foreign key matches no parent row, When read, Then it is listed with the
   check's reason.
3. Given an INSERT into a table that is neither in the script nor in the open schema, an unknown
   column, or a row with the wrong number of values, When read, Then those rows aren't imported
   and each case is listed with its line.
4. Given more than 1,000 rows for one table, When read, Then the first 1,000 are kept and the rest
   are listed once with the line they start on.

### User Story 3 – Add rows to the open schema (Priority: P2)

**Acceptance Scenarios**

1. Given a schema with tables open in the editor and a script with only INSERTs, When the user
   reads it, Then the review says the rows will be added to the open schema, with counts per
   table, and Add rows appends them in one undoable step.
2. Given existing rows, When imported rows repeat a primary key, Then they are listed as
   duplicate-key errors.

### User Story 4 – Statements that aren't rows are reported (Priority: P2)

**Acceptance Scenarios**

1. Given `INSERT … SELECT`, `INSERT … DEFAULT VALUES`, `ON CONFLICT`, `RETURNING`, `OUTPUT`, or a
   function call, cast or expression among the values, When read, Then the statement is listed as
   skipped with its line and reason, and none of its rows are imported.

### User Story 5 – SQL Server seed scripts (Priority: P2)

**Acceptance Scenarios**

1. Given a SQL Server script with `[dbo].[T]`, `N'…'` strings and `GO` batches, When read, Then its
   rows import like PostgreSQL ones; `bit` 1/0 become true/false for boolean columns.

### Edge Cases

- Strings: `''` escapes, PostgreSQL `E'…'` and dollar quotes, SQL Server `N'…'`.
- Negative numbers (`-7`) are values; `1 + 2` is an expression and skipped.
- A table name in another case: matched case-insensitively (an exact match wins).
- An INSERT before its CREATE TABLE in the same script still fills that table.
- Signed-out import (new local model) and signed-in import (new project) both keep the rows.
- The script limits of features 007/012 (1 MB, 10,000 statements, 3 s) still apply.

## Requirements

### Functional Requirements

- **FR-001**: The engine MUST read `INSERT [INTO] table [(columns)] VALUES (…)[, (…)]` in both
  dialects and return, per statement, the table name, column names (or none) and per row its line
  and values, without executing anything.
- **FR-002**: Values MUST be numbers (optionally signed), strings (`''` escapes; `E'…'` and dollar
  quotes in PostgreSQL; `N'…'` in SQL Server), `true`/`false` (PostgreSQL), `NULL` and `DEFAULT`.
- **FR-003**: `INSERT … SELECT`, `DEFAULT VALUES`, `OVERRIDING`, `ON CONFLICT`, `RETURNING`,
  `OUTPUT`, and any other value form (function call, cast, operator) MUST skip the statement with
  an SF-I001 report item naming the reason and the line.
- **FR-004**: The engine MUST keep at most 1,000 rows per table name and report the rest once
  (SF-I016, skipped) with the line they start on.
- **FR-005**: The import summary MUST include the number of rows read (`rows`).
- **FR-006**: The editor MUST match each INSERT to a table of the target model by name (exact,
  else case-insensitive) and each column likewise; an omitted column list means the table's
  column order.
- **FR-007**: `DEFAULT` and omitted columns MUST leave the cell not set; `NULL` sets NULL; other
  values are stored as text; for SQL Server scripts `1`/`0` in boolean columns become
  `true`/`false`.
- **FR-008**: An INSERT into an unknown table, a row naming an unknown column, a row with a value
  count different from its columns, and rows beyond 1,000 per table (counting existing rows) MUST
  NOT be imported and MUST be reported with their line (SF-I017, "Skipped").
- **FR-009**: After matching, the editor MUST run the data checks SF-V100 – SF-V108 on the target
  model and list every failing imported row with its line and reason (SF-I018, a new "Imported
  with problems" group of the report, counted in "Import with n problems"); those rows are still
  imported.
- **FR-010**: The review MUST show the row count per table and the total.
- **FR-011**: A script with no CREATE TABLE, read while a schema with tables is open in the editor,
  MUST add its rows to that schema (appended), in one undoable step, after the review.
- **FR-012**: A script with CREATE TABLE MUST create the model or project as before, with its rows.
- **FR-013**: Fixtures MUST include `samples/shop-test/shop-schema.sql` and `shop-seed.sql`; the
  two together import 8 tables and all 200 rows with an empty report.
- **FR-014**: CSP, keyboard access and WCAG 2.2 AA of the import dialog MUST be kept; the row
  counts are text in the review (no new live region beyond the existing announcement, which adds
  the row count).

### Key Entities

- **Insert** (engine → editor): table, line, column, columns or null, rows (line, values: text,
  null or `{default: true}`).

## Success Criteria

- **SC-001**: The shop sample imports 8 tables and 200 rows with no report items.
- **SC-002**: Every golden SQL fixture with rows (`data-basic.sql`) imports back the exact values
  of its model's rows.
- **SC-003**: No row is lost without a report item: rows read = rows imported + rows reported as
  not imported.

## Assumptions

- Out of scope: COPY, multi-table merges of schema (adding tables to the open schema), UPDATE /
  DELETE / MERGE, evaluating expressions or casts.
