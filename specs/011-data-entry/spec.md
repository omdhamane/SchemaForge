# Feature Specification: Faster data entry (CSV import and sample rows)

**Feature Branch**: `011-data-csv-generate`

**Created**: 2026-12-13

**Status**: Draft

**Input**: User description: "Faster data entry in the table data editor. (1) CSV import into a table: choose a file, map CSV headers to columns (auto-match by name), preview with per-cell errors using the existing value checks, then append or replace rows; max 1,000 rows and 1 MB; UTF-8 with or without BOM, comma or semicolon. (2) Generate sample rows: pick a row count per table; values respect type, length/precision, NOT NULL, primary key and unique, and foreign keys pick existing parent rows (parents generated first); identity columns are left to the database; the same seed gives the same rows. Both go through undo/redo and autosave. No raw SQL; inserts still come from the engine. Keep CSP, keyboard access, WCAG 2.2 AA."

## Context

- Feature 010 added rows to the model (`data` section, at most 1,000 rows per table), the data
  grid, the data checks `SF-V100` – `SF-V108` (editor and engine, shared fixtures), INSERT
  generation in the engine and the sandbox check.
- Rows are entered cell by cell or pasted from a spreadsheet. A CSV file can't be imported, and
  there is no quick way to fill tables with plausible test data.
- Values are text in PostgreSQL's input form; a cell is a value, NULL or not set (default).

## Clarifications

### Session 2026-12-13

- Q: Can rows with problems be imported from a CSV? → A: Yes, like pasted rows: the preview shows
  every problem per cell and the button says "Import with n problems". Problems then show in the
  grid and block Generate SQL, as for any data issue.
- Q: What does an empty CSV field become? → A: NULL, as when pasting; `""` (quoted, empty) is the
  empty string. A table column without a mapped CSV column is not set.
- Q: How is the delimiter chosen? → A: Detected from the header line (the more frequent of `,` and
  `;` outside quotes; comma on a tie), and can be changed in the dialog.
- Q: Do generated rows fill nullable columns and columns with defaults? → A: Nullable columns get
  values (no random NULLs, so foreign keys always point somewhere). Identity columns and columns
  with a default that are in no key and no foreign key are left not set, so the database's
  default applies.
- Q: Are generated rows appended or do they replace? → A: Appended to existing rows, unless
  "Replace existing rows" is ticked; one undo step for all tables.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Import a CSV file into a table (Priority: P1)

From the data grid a user chooses "Import CSV…", picks a file, checks how CSV headers map to the
table's columns (matched by name), sees a preview with problems marked per cell, and appends or
replaces the rows.

**Independent Test**: Import a 3-row CSV with a header into an empty table; the rows appear;
Ctrl+Z removes them; a second import with "Replace" swaps them.

**Acceptance Scenarios**:

1. **Given** a table `person (id, name, email)` and a CSV `ID;Name;e-mail`, **When** the file is
   chosen, **Then** the delimiter `;` is detected and `ID`→`id`, `Name`→`name` are matched
   (case-insensitive, ignoring spaces, `-` and `_`); `e-mail`→`email`; unmatched headers show
   "Don't import".
2. **Given** the mapping, **When** the user changes a column's source, **Then** the preview updates.
3. **Given** the preview, **When** a value fails a check (for example `abc` in an integer column),
   **Then** the cell is marked with the check's message, and the problem count is shown.
4. **Given** "Append", **When** the user imports, **Then** the rows are added after the existing ones;
   with "Replace", existing rows are removed first. Either is one undo step.
5. **Given** a file over 1 MB, more than 1,000 data rows (or more than fit when appending), invalid
   UTF-8, or no header, **When** chosen, **Then** it is refused with the reason and nothing changes.
6. **Given** a UTF-8 file with a BOM and CRLF line ends, **When** imported, **Then** the BOM is
   ignored and values are read correctly; quoted fields may hold the delimiter, `""` and line breaks.

### User Story 2 - Generate sample rows (Priority: P1)

A user chooses "Generate sample rows…", sets a row count per table and a seed, and gets rows that
pass the data checks: right types and sizes, NOT NULL filled, unique keys unique, foreign keys
pointing at existing parent rows.

**Independent Test**: For a model with `customer` and `purchase (customer_id → customer)`, generate
5 customers and 10 purchases: no data issues; every purchase references a customer; the same seed
on the same model gives identical rows.

**Acceptance Scenarios**:

1. **Given** the dialog, **When** the user sets counts and generates, **Then** parent tables are
   filled before their children and every foreign key value matches a parent row (existing or
   generated).
2. **Given** generated rows, **When** checked, **Then** there are no `SF-V100` – `SF-V108` issues.
3. **Given** identity columns, **When** generating, **Then** they are not set.
4. **Given** the same model, counts and seed, **When** generating twice (undoing in between),
   **Then** the rows are identical; another seed gives other values.
5. **Given** a request that can't be satisfied (a child with rows requested whose parent table has
   no rows and gets none, a unique `boolean` beyond 2 rows, more than 1,000 rows in a table),
   **When** generating, **Then** nothing changes and the reason names the table.

### Edge Cases

- CSV with fewer fields in a row than headers: missing fields are NULL; more fields: the extras are
  ignored (reported once).
- Duplicate CSV header names: the first matches; all can still be chosen by position.
- Self-referencing foreign keys: a generated row references an earlier row of the same table, the
  first one itself when the foreign key targets the row's own key, or NULL when nullable.
- Composite keys: generated tuples are unique; composite foreign keys take all their values from
  one parent row.
- `char(n)` / `varchar(n)` too short for unique values: refused with the reason.
- Columns of types without a natural sample (json, bytea, interval) get simple valid values.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: "Import CSV…" MUST be in the data grid's toolbar and the palette (`data.importCsv`).
- **FR-002**: Files MUST be at most 1 MB and 1,000 data rows; strict UTF-8 with an optional BOM;
  delimiter `,` or `;` (detected, changeable); RFC 4180 quoting; LF or CRLF; first line is the header.
- **FR-003**: Headers MUST be matched to columns by normalized name (lowercase, without spaces,
  `-`, `_`); each table column can be mapped to any CSV column or to "Don't import".
- **FR-004**: The preview MUST show the rows as they would be imported, with each cell's problems
  from the existing data checks (computed on the resulting model), and the problem count.
- **FR-005**: Append MUST be refused when the table would exceed 1,000 rows; Replace removes the
  existing rows. Import is one command (one undo step).
- **FR-010**: "Generate sample rows…" MUST be in the grid's toolbar and the palette
  (`data.generate`): a row count (0 – 1,000) per table, a seed (integer, default 1), and "Replace
  existing rows".
- **FR-011**: Generated values MUST pass `SF-V100` – `SF-V108` (type grammar, length, precision and
  scale, NOT NULL, primary key and unique keys including unique indexes, foreign keys, no cycles).
- **FR-012**: Tables MUST be generated in foreign-key order; foreign keys take their values from one
  parent row (existing or generated); self-references as in Edge Cases. A foreign key whose parent
  table has no rows (existing or generated) is NULL when all its columns are nullable, and makes
  the request impossible otherwise (FR-015).
- **FR-013**: Identity columns and defaulted columns outside keys and foreign keys MUST be left not
  set. Exception: an identity column that a foreign key references gets explicit unique values, so
  child rows can point at it (its value isn't known before insert otherwise; `GENERATED BY DEFAULT`
  accepts explicit values).
- **FR-014**: Generation MUST be deterministic for the same model, counts and seed.
- **FR-015**: An impossible request MUST change nothing and name the table and reason.
- **FR-016**: Generation is one command for all tables (one undo step).
- **FR-020**: Both dialogs MUST be keyboard-operable and meet WCAG 2.2 AA; the CSP stays unchanged;
  no SQL is produced in the editor (INSERTs still come from the engine).

### Key Entities

- **CSV import**: file name, delimiter, header, rows (text or NULL), mapping (column → CSV index or
  none), mode (append | replace).
- **Sample request**: counts per table, seed, replace flag.

## Success Criteria *(mandatory)*

- **SC-001**: Importing a 1,000-row, 10-column CSV (up to the preview) takes under 1 s.
- **SC-002**: Generated rows for every valid shared fixture and a range of seeds produce zero data
  issues (property test).
- **SC-003**: Generating 1,000 rows in each of 5 related tables takes under 1 s.
- **SC-004**: Both flows can be completed with the keyboard alone; axe reports no violations.

## Assumptions

- The CSV is read in the browser (FileReader / `File.text()`); nothing is uploaded.
- Generated values are ASCII and plausible, not realistic personal data.

## Out of Scope

- Other encodings and delimiters (tab), CSV export, realistic fake data (names, addresses).
