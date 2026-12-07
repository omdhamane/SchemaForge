# Feature Specification: Table data editor

**Feature Branch**: `009-table-data`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "Table data editor. Users create, view, edit and delete rows per table in a grid (type-aware cell editors, NULL support, paste from spreadsheet). Live checks: NOT NULL, type/length/precision, primary-key and unique duplicates, foreign keys that must match an existing parent row. Rows are saved in the model (an additive canonical-schema data section, max 1,000 rows per table) with revisions, undo/redo and autosave. Generate SQL adds INSERT statements in dependency order; the engine writes them from values with escaped literals, never raw user SQL (ADR-0012 stays true). "Check data in sandbox" runs schema plus rows and shows the stored rows or the exact constraint error. Editor and Python engine must agree on the data checks (shared fixtures). Keep CSP, keyboard access and WCAG 2.2 AA. Out of scope: editing real databases, CSV import, auto-generated fake data."

## Context

What exists today that this feature builds on:

- **The canonical model** (format version 1, `packages/contracts/canonical-schema/v1`) holds the
  schema (tables, 20 PostgreSQL types with length, precision and scale, NOT NULL, defaults,
  identity, primary keys, unique constraints, indexes, foreign keys) and the layout. It has no
  rows. The editor's model types and the engine's Pydantic models are generated from it.
- **Validation** (features 001 and 003): the editor and the Python schema engine run the same
  rule catalogue (`SF-V001` …), proven on shared fixtures (`fixtures/canonical-schema/v1/
  semantic`, compared as `{ code, targetId }`). An error refuses SQL generation (`MODEL_INVALID`).
- **Generate SQL** (feature 003): the engine writes deterministic PostgreSQL 17 DDL in one
  transaction, golden-tested and applied to a real PostgreSQL in CI.
- **Projects** (feature 004): the whole model document is a project revision; autosave and
  history store whatever the document holds. **Undo/redo** (feature 006) covers every command.
- **The sandbox** (feature 005, ADR-0012): the editor sends only a revision number. The
  orchestrator loads that revision, the engine generates the script, and the worker runs it in a
  disposable database and returns the catalog it created, or the first error (SQLSTATE, message,
  detail, line). Constitution IV.6 and ADR-0012 decision 4: the sandbox only accepts
  engine-generated DDL until an ADR expands it.

## Clarifications

### Session 2026-12-08

- Q: How is a value that the user hasn't entered stored, compared with an explicit NULL? → A:
  Three states per cell: **not set** (the column is left out of the INSERT, so its default or
  identity applies), **NULL**, or a **value** stored as text in PostgreSQL's input form. A new
  row starts with every cell not set.
- Q: Should data check errors block Generate SQL and the sandbox, like schema errors? → A: Yes.
  Data issues are validation errors with their own codes; the engine never writes INSERTs it
  knows will fail. "Check data in sandbox" then proves the rows on PostgreSQL and shows them;
  any error PostgreSQL still raises (one the checks can't foresee) is shown exactly, with its
  row.
- Q: In what order are rows inserted, and what about rows that reference each other? → A: One
  INSERT per row, ordered so every referenced parent row comes first (tables in schema
  dependency order, then row order). Rows that reference each other in a cycle can't be inserted
  with non-deferrable foreign keys, so the checks report them (`SF-V107`).
- Q: What does a pasted empty spreadsheet cell become? → A: NULL. The text `NULL` stays text.
  Paste fills from the active cell rightwards and downwards, adds rows as needed (up to 1,000),
  and is one undo step.
- Q: How many stored rows does the sandbox show? → A: Up to 100 rows per table, values as text,
  long values cut at 200 characters, with "showing 100 of n".

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Enter rows in a grid (Priority: P1)

A user opens "Edit data" for a table and sees a grid: one column per table column (name and
type in the header), one row per data row. They add rows, type values, set a cell to NULL or back
to "default", and delete rows. Every change can be undone, and the rows are saved with the model.

**Why this priority**: Without entering rows nothing else in this feature has a purpose.

**Independent Test**: Add a table with three columns, open Edit data, add two rows, enter values,
set one cell to NULL, delete a row, undo, save and reopen: the rows are as left.

**Acceptance Scenarios**:

1. **Given** a table, **When** the user chooses "Edit data…" (table menu, Properties or the
   command palette), **Then** a grid opens with the table's columns and its rows (none at first).
2. **Given** the grid, **When** the user adds a row and types into a cell, **Then** the value is
   stored; a boolean column offers true/false, a date column a date field, json a multi-line field.
3. **Given** a cell, **When** the user presses Delete or chooses "Set NULL", **Then** it is NULL
   (shown as `NULL`); "Use default" makes it not set (shown as `default`).
4. **Given** changes, **When** the user presses Ctrl+Z / Ctrl+Shift+Z, **Then** each add, edit,
   delete or paste is undone and redone as one step.
5. **Given** a saved local file or a server project, **When** it is reopened, **Then** the rows
   are there; a server project autosaves them as a new revision.
6. **Given** 1,000 rows, **When** the user tries to add one more, **Then** it is refused with
   "A table holds at most 1,000 rows."

---

### User Story 2 - See problems as you type (Priority: P1)

While editing, every cell and row with a problem is marked and explained: NULL in a NOT NULL
column, a value that isn't valid for the type, text longer than the column allows, a number
outside its precision or scale, a duplicate primary key or unique value, and a foreign key value
with no matching parent row.

**Why this priority**: Live checks are what make the data correct before it reaches SQL.

**Independent Test**: Enter each kind of bad value from the shared fixtures; the grid marks the
cell and the problems list names it; the editor and the engine report the same codes.

**Acceptance Scenarios**:

1. **Given** a NOT NULL column without default, **When** a cell is NULL or not set, **Then** the
   cell is marked "Can't be NULL" (`SF-V100`).
2. **Given** an integer column, **When** the value is `12.5` or `abc`, **Then** "Not a valid
   integer" (`SF-V101`); a varchar(5) value of 6 characters "Longer than 5 characters"
   (`SF-V102`); `123.456` in numeric(5,2) "Doesn't fit numeric(5, 2)" (`SF-V103`).
3. **Given** two rows with the same primary key, **When** the second is entered, **Then** the
   later row is marked duplicate (`SF-V104`); the same for a unique constraint or unique index
   (`SF-V105`), where NULLs never count as duplicates.
4. **Given** a foreign key, **When** a child row's key has no parent row with equal values,
   **Then** the row is marked (`SF-V106`); a key with any NULL column isn't checked (MATCH
   SIMPLE).
5. **Given** problems, **When** the user opens the problems list or the Valid badge, **Then**
   each problem names its table, row number and column and moves focus to the cell.

---

### User Story 3 - Paste from a spreadsheet (Priority: P2)

A user copies a block of cells from a spreadsheet and pastes into the grid. The block fills from
the active cell; missing rows are added.

**Why this priority**: The quickest way to enter more than a few rows.

**Independent Test**: Paste a 3 × 4 tab-separated block at row 1, column 1 of a 2-row table: two
rows are filled, one is added, the extra column is reported, and Ctrl+Z removes it all.

**Acceptance Scenarios**:

1. **Given** the grid, **When** tab-separated text (with Excel-style quoting for tabs, quotes and
   line breaks) is pasted, **Then** it fills from the active cell; empty fields become NULL.
2. **Given** more pasted rows than the table has, **When** pasting, **Then** rows are added, up to
   1,000; more is refused with a message and nothing is pasted.
3. **Given** more pasted columns than remain, **When** pasting, **Then** the extra columns are
   left out and the message says how many.
4. **Given** a paste, **When** the user presses Ctrl+Z, **Then** the whole paste is undone.

---

### User Story 4 - INSERT statements in Generate SQL (Priority: P2)

Generate SQL now ends with INSERT statements for every row, parents before children, after the
schema. The engine writes each value as an escaped literal; nothing the user typed becomes SQL.

**Why this priority**: The rows are only useful outside SchemaForge as SQL.

**Independent Test**: Generate SQL for the data fixture: the script equals its golden file and
applies cleanly to PostgreSQL 17, and a hostile value (quotes, backslashes, `'); DROP TABLE`)
is stored as text.

**Acceptance Scenarios**:

1. **Given** rows, **When** the user generates SQL, **Then** after the DDL there is one
   `INSERT INTO … (…) VALUES (…);` per row, each preceded by a `-- Row <row ID>` comment,
   parents before children, inside the same transaction.
2. **Given** a not-set cell, **When** SQL is generated, **Then** its column is left out of that
   row's INSERT (a row with nothing set is `DEFAULT VALUES`).
3. **Given** data problems, **When** SQL is generated, **Then** it is refused with the problems
   listed, like schema errors.

---

### User Story 5 - Check data in the sandbox (Priority: P3)

From the grid, a signed-in user chooses "Check data in sandbox". The saved revision runs in the
sandbox with its rows; the result shows the stored rows per table, or PostgreSQL's exact error
with the row it came from.

**Why this priority**: Proof on a real PostgreSQL; useful but depends on the stack.

**Independent Test**: On the stack, a project with rows runs in the sandbox: the panel lists each
table's stored rows; a row PostgreSQL rejects shows the SQLSTATE, message and detail, and "Row n
of table" with a button that opens it.

**Acceptance Scenarios**:

1. **Given** a server project with rows, **When** the user chooses "Check data in sandbox",
   **Then** the sandbox runs the saved revision (asking about unsaved changes as today) and the
   result lists each table with its stored rows (up to 100, "showing 100 of n").
2. **Given** a run that PostgreSQL stops at an INSERT, **When** the result opens, **Then** it shows
   the exact error (SQLSTATE, message, detail) and the table and row number, with "Go to row".
3. **Given** a local (signed-out) model, **Then** the command explains that the sandbox needs a
   saved project.

### Edge Cases

- **Schema edits**: deleting a column removes its values from every row; deleting a table removes
  its rows; both are one undo step with the schema change. Renaming changes nothing in the data.
  Changing a type keeps the values, which are then checked against the new type.
- **Unknown references in a file**: values for a column or rows for a table that doesn't exist
  are reported (`SF-V108`) and never written as SQL.
- **Identity columns**: a set value is inserted explicitly (allowed by `BY DEFAULT`).
- **Defaults**: a not-set cell in a column with a default or identity is fine; without either it
  counts as NULL for the NOT NULL check.
- **NUL characters** can't be stored by PostgreSQL in any value: `SF-V101`.
- **Equality** for duplicates and foreign keys uses PostgreSQL's meaning per type (`1.0` equals
  `1` for numeric, `char` ignores trailing spaces, uuid is case-insensitive, timestamps compare as
  instants); json, jsonb and bytea compare as written (lowercase hex for bytea).
- **Large data**: 1,000 rows per table; values at most 10,000 characters (structure).
- **Self-reference**: a row referencing itself is fine; rows referencing each other in a cycle
  are `SF-V107`.

## Requirements *(mandatory)*

### Functional Requirements

**Model**

- **FR-001**: The canonical model MUST gain an optional `data` section (additive, format version
  1): rows per table, each with a stable row ID and values keyed by column ID; a value is a
  string or `null`; an absent key means not set. At most 1,000 rows per table and 10,000
  characters per value (structural).
- **FR-002**: Files without `data` MUST keep opening and saving unchanged (no `data` key written
  when there are no rows).
- **FR-003**: Deleting a column or table MUST remove its values or rows in the same command.

**Grid**

- **FR-010**: "Edit data…" MUST be reachable from the table menu, the Properties panel and the
  command palette (`data.edit`), for the selected or focused table.
- **FR-011**: The grid MUST show one column per table column (name, type, PK/FK/NN markers) and
  one row per data row with its number; cells show the value, `NULL` or `default`.
- **FR-012**: Cell editors MUST follow the type: boolean a true/false choice, date a date field,
  json/jsonb a multi-line field, numbers a numeric keyboard, text a text field.
- **FR-013**: The grid MUST support Add row, Delete row(s), Set NULL, Use default, and editing
  by typing, Enter or F2; Escape cancels, Enter commits and moves down, Tab commits and moves
  right; arrow keys, Home/End and Ctrl+Home/End move.
- **FR-014**: Paste MUST read tab-separated text with Excel-style quoting and follow US3.
- **FR-015**: Every grid change MUST be one undoable command, and dirty tracking, Save, autosave
  and revisions MUST include the data.
- **FR-016**: Adding beyond 1,000 rows MUST be refused with a message.

**Checks** (codes in `contracts/data-checks.md`; errors)

- **FR-020**: `SF-V100` NULL (or not set without default/identity) in a NOT NULL column.
- **FR-021**: `SF-V101` value invalid for the type (grammar per type in the contract), or a NUL.
- **FR-022**: `SF-V102` text longer than the column's length (code points; `char` without length
  is 1).
- **FR-023**: `SF-V103` number outside precision/scale.
- **FR-024**: `SF-V104` duplicate primary key; `SF-V105` duplicate unique constraint or unique
  index; the later row is reported; NULLs are never equal.
- **FR-025**: `SF-V106` foreign key without a matching parent row (MATCH SIMPLE).
- **FR-026**: `SF-V107` rows referencing each other in a cycle.
- **FR-027**: `SF-V108` data for a table or column that doesn't exist.
- **FR-028**: Data issues target a row (`targetKind: row`, `targetId: row ID`) and, for a cell,
  a column (`columnId`); the editor and the engine MUST report the same `{ code, targetId,
  columnId }` set for every shared fixture.
- **FR-029**: Checks run live (on every change) and MUST stay responsive: 1,000 rows × 20 columns
  checked in under 100 ms in the editor.

**SQL**

- **FR-030**: Generate SQL MUST append, before `COMMIT`, one INSERT per row in dependency order
  (FR clarifications), each value an SQL string literal with `'` doubled (standard-conforming
  strings, set by the script), `NULL` for NULL, columns not set left out, `DEFAULT VALUES` when
  none is set.
- **FR-031**: Every row MUST be preceded by `-- Row <row ID>`; no name or value appears in a
  comment, and the output doesn't depend on the order of tables in the model.
- **FR-032**: The output MUST be deterministic and golden-tested, and the golden data scripts MUST
  apply cleanly to PostgreSQL 17 in CI.
- **FR-033**: Generation MUST be refused when any data check fails (like schema errors).

**Sandbox**

- **FR-040**: ADR-0016 MUST record that the sandbox also runs engine-generated INSERT statements
  built from model values (Constitution IV.6); the request stays `{ revision }` and no SQL comes
  from the client.
- **FR-041**: After a successful run the worker MUST read back up to 100 rows per table (values
  as text, cut at 200 characters, in insertion order) and return them with the row count.
- **FR-042**: The sandbox panel MUST show the stored rows per table; for an error in the data part
  it MUST show the exact PostgreSQL error and the table and row number ("Go to row").
- **FR-043**: "Check data in sandbox" MUST be in the grid and the palette, and run the sandbox for
  the current server project.

**Accessibility and security**

- **FR-050**: The grid MUST follow the ARIA grid pattern (one tab stop, arrow-key navigation,
  labelled cells, `aria-invalid` and a description for cells with problems) and meet WCAG 2.2 AA
  (axe: no violations; targets ≥ 24 px).
- **FR-051**: The CSP MUST stay unchanged.

### Key Entities

- **Row**: ID (`row_<ULID>`), values (column ID → text or NULL; absent = not set).
- **Table data**: a table's rows, in order.
- **Data issue**: code, severity, row, optional column, table, message.
- **Stored rows** (sandbox): per table, column names, up to 100 rows of text values, total count.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For every shared data fixture the editor and the engine report the identical
  `{ code, targetId, columnId }` set (CI).
- **SC-002**: Every golden data script applies to PostgreSQL 17 with no error, and every
  "violating" fixture forced through PostgreSQL fails with the SQLSTATE its check predicts.
- **SC-003**: A user enters 10 rows of 5 columns, including one paste, in under 3 minutes with
  the keyboard only.
- **SC-004**: Checks for 1,000 rows × 20 columns take under 100 ms in the editor.
- **SC-005**: No user-entered text appears in generated SQL except inside string literals (tested
  with hostile values).
- **SC-006**: axe reports no violations in the grid in each state; no CSP violation.

## Assumptions

- Values are text in PostgreSQL's input form; the checks accept a documented, stricter grammar
  (for example booleans `true`/`false`, ISO dates, ISO 8601 intervals).
- 1,000 rows per table keeps documents and sandbox runs small; the grid renders all rows.
- The sandbox path needs the stack and a saved project, as today.

## Out of Scope

- Editing real databases, CSV import, generated fake data, data in SQL import.
