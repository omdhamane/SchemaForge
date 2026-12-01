# Feature Specification: Visual Database Modeling Editor (MVP 1)

**Feature Branch**: `001-visual-schema-editor`

**Created**: 2026-11-05

**Status**: Draft

**Input**: User description: "Visual database modeling editor for SchemaForge (MVP 1, single user, PostgreSQL only). A user opens a canvas and visually designs a relational schema: create, rename and delete tables with unique names; add columns with name, data type, length/precision, nullable, default and identity; define single and composite primary keys and unique constraints; create foreign keys between compatible columns with ON DELETE/ON UPDATE actions; see relationships as edges whose cardinality (1:1, 1:N) is derived from the actual constraints, with N:M only through explicit junction tables; pan, zoom, drag and auto-layout tables, with positions stored separately from the schema meaning; see live validation status and click an error to focus the affected table; save the model to a canonical JSON file and reopen it with no data loss. Every essential action must also work without drag-and-drop via keyboard. Must stay responsive with 100 tables and 1,000 columns. Out of scope: authentication, server-side project storage, SQL import, SQL execution, collaboration, other SQL dialects. Layout follows the SchemaForge reference: dark navy header, left Modeling Tools panel, grid canvas, right Properties panel."

## Clarifications

### Session 2026-11-05

- Q: How are tables, columns, and constraints identified, and how do foreign keys refer to them? → A: Every table, column, and constraint has a stable, immutable ID; foreign keys reference IDs, not names.
- Q: Does "no server-side storage" forbid the editor from calling any server, such as a validation service? → A: No; FR-003 forbids only sign-in and server-side storage of models.
- Q: Which default values are allowed for columns in MVP 1? → A: Literals plus an allow-list: `now()`, `current_timestamp`, `gen_random_uuid()`, `true`/`false`.
- Q: What happens when a foreign key uses `SET DEFAULT` but a child column has no default? → A: A validation error is raised on the foreign key.
- Q: Is undo/redo part of MVP 1? → A: No; it is recorded as a known limitation.
- Q: Are basic indexes (product FR-008) in scope for this feature? → A: Yes; single- and multi-column indexes, optionally unique, using the default (B-tree) method only (FR-034 to FR-037).

### Plan review 2026-11-05

- Q: Do unique indexes count like unique constraints? → A: Yes, as in PostgreSQL: a unique index can be the target of a foreign key and makes a covered foreign key 1:1 (FR-040, FR-041, FR-051).
- Q: Must foreign-key parent columns match the key's column order? → A: No; as in PostgreSQL they must form the same column set as the parent's key; child and parent columns are paired in the order the user gives.
- Q: Does panning or zooming make the model "unsaved"? → A: No; the view is saved with the model but view-only changes do not trigger unsaved-change warnings (FR-087).
- Q: How are single-key shortcuts made accessible? → A: They work only while the canvas has focus and can be turned off (FR-093, WCAG 2.1.4). The canvas is one Tab stop; arrow keys move between tables and Shift+arrow keys move the selected table (US-6).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Design tables and columns on a canvas (Priority: P1)

A database designer opens a new, empty model and builds tables on a grid canvas. They create
tables, give each a unique name, add columns (name, data type, length/precision, nullable,
default, identity), mark one or more columns as the primary key, and define unique constraints.
They rename and delete tables and columns as the design evolves. Everything is edited through
the left Modeling Tools panel, the canvas, and the right Properties panel.

**Why this priority**: Tables and columns are the foundation of every schema; without them no
other story has anything to act on. This slice alone lets a user sketch a schema.

**Independent Test**: Starting from an empty model, create three tables with typed columns,
a single-column primary key on one, a composite primary key on another, and a unique constraint
on the third; rename one table and delete another. Verify the canvas and Properties panel show
exactly the resulting structure.

**Acceptance Scenarios**:

1. **Given** an empty model, **When** the user creates a table, **Then** a new table appears on
   the canvas with a default unique name (e.g. `table_1`) and is selected for editing.
2. **Given** a table named `customer` exists, **When** the user renames another table to
   `customer` or `Customer`, **Then** the rename is rejected with a message stating the name is
   already in use, and the original name is kept.
3. **Given** a selected table, **When** the user adds a column `price` of type `numeric` with
   precision 10 and scale 2, not nullable, **Then** the column appears in the table with those
   properties shown in the Properties panel.
4. **Given** a table with columns `order_id` and `line_no`, **When** the user marks both as the
   primary key, **Then** a single composite primary key over both columns is shown, and both
   columns become not nullable.
5. **Given** a column with type `integer`, **When** the user sets it as an identity column,
   **Then** it is marked identity and any default value is disallowed for it.
6. **Given** a table with columns, **When** the user deletes the table and confirms, **Then** the
   table, its columns, its constraints, and any relationships to or from it are removed.
7. **Given** a table with columns `customer_id` and `created_at`, **When** the user adds an index
   over both columns in that order, **Then** the index is listed in the Properties panel with its
   ordered columns and a deterministic default name, and is saved with the model.

---

### User Story 2 - Create relationships with derived cardinality (Priority: P1)

The designer links tables with foreign keys. They choose source column(s) in the child table and
the referenced primary key or unique column(s) in the parent table, and set ON DELETE / ON UPDATE
actions. The canvas draws an edge between the tables with a cardinality marker (1:1 or 1:N)
that is computed from the actual constraints, never chosen freely. Many-to-many relationships
are modeled only through an explicit junction table.

**Why this priority**: Relationships are what make a schema relational and are the central value
of a visual modeler; the constitution requires that displayed cardinality never contradicts the
constraints.

**Independent Test**: With tables `customer(id PK)` and `order(id PK, customer_id)`, create a
foreign key `order.customer_id → customer.id`; verify a 1:N edge. Then add a unique constraint on
`order.customer_id`; verify the edge becomes 1:1. Then build a junction table
`order_product(order_id, product_id)` and verify two 1:N edges are shown.

**Acceptance Scenarios**:

1. **Given** `order.customer_id` (integer) and `customer.id` (integer, primary key), **When** the
   user creates a foreign key between them, **Then** an edge is drawn showing one `customer` to
   many `order` rows.
2. **Given** that foreign key, **When** the user adds a unique constraint (or primary key) covering
   exactly `order.customer_id`, **Then** the edge updates to 1:1 without any further action.
3. **Given** a foreign-key column that is nullable, **When** the edge is displayed, **Then** the
   parent end is shown as optional (zero-or-one); when not nullable it is shown as mandatory
   (exactly one).
4. **Given** `order.customer_id` of type `text` and `customer.id` of type `integer`, **When** the
   user tries to create a foreign key between them, **Then** the action is blocked with a message
   explaining the types are incompatible.
5. **Given** a target column that is not covered by a primary key, unique constraint, or unique
   index, **When** the user tries to reference it, **Then** the action is blocked with a message
   explaining that a foreign key must reference a primary key or unique constraint/index.
6. **Given** a foreign key, **When** the user sets ON DELETE to `CASCADE` and ON UPDATE to
   `NO ACTION`, **Then** those actions are shown in the Properties panel and saved with the model.
7. **Given** the user wants a many-to-many link, **When** they look for a direct N:M option,
   **Then** none exists; instead the user creates a junction table with two foreign keys and the
   canvas shows two 1:N edges.

---

### User Story 3 - Save and reopen a model without data loss (Priority: P1)

The designer saves the model to a canonical JSON file on their own device and later reopens it.
The reopened model is identical in meaning and layout to what was saved. Saving the same model
twice produces byte-identical files.

**Why this priority**: With no server storage in MVP 1, saving to a file is the only way to keep
work. Without it, every other story loses its value when the page is closed.

**Independent Test**: Build a model with tables, composite keys, unique constraints, foreign keys
with actions, and arranged positions; save it; reload the application; open the file; verify
every table, column property, constraint, relationship, and position matches. Save again and
verify the file is byte-identical to the first.

**Acceptance Scenarios**:

1. **Given** a model with content, **When** the user saves, **Then** a file is written to the
   user's device containing the full schema and, in a separate section, the layout.
2. **Given** a previously saved file, **When** the user opens it, **Then** every table, column,
   constraint, relationship, and table position is restored exactly.
3. **Given** an unchanged model, **When** the user saves twice, **Then** both files are
   byte-identical.
4. **Given** a file that is malformed, not a SchemaForge model, or from an unsupported format
   version, **When** the user opens it, **Then** the open is refused with a clear message and the
   currently loaded model is left unchanged.
5. **Given** a model with unsaved changes, **When** the user opens another file, starts a new
   model, or closes the page, **Then** they are warned and can cancel.
6. **Given** a model that has validation errors, **When** the user saves, **Then** the save
   succeeds (work in progress can be saved) and the errors are restored on reopen.

---

### User Story 4 - Live validation with click-to-focus (Priority: P2)

As the designer edits, a validation status shows whether the model is valid and lists every error
and warning. Clicking an issue pans and zooms the canvas to the affected table, selects it, and
opens the relevant item in the Properties panel.

**Why this priority**: Validation turns the editor from a drawing tool into a trustworthy design
tool, but users can still sketch and save without it.

**Independent Test**: Create a table without a primary key and a column with an empty name; verify
the status shows one warning and one error; click the error and verify the canvas focuses the
affected table and the column is selected in the Properties panel; fix it and verify the issue
disappears.

**Acceptance Scenarios**:

1. **Given** a valid model, **When** the user views the validation status, **Then** it shows the
   model as valid with zero errors and zero warnings.
2. **Given** the user introduces an error (e.g. an identity column of type `text`), **When** the
   edit is applied, **Then** the status updates to show the error without any explicit "validate"
   action.
3. **Given** the issue list contains an error on a table outside the visible area, **When** the
   user activates that issue (click or keyboard), **Then** the canvas brings the table into view,
   selects it, and highlights the affected element.
4. **Given** the user fixes the cause of an issue, **When** the edit is applied, **Then** the issue
   is removed from the list.

---

### User Story 5 - Navigate and arrange the canvas (Priority: P2)

The designer pans and zooms the canvas, drags tables to arrange them, and can run auto-layout to
tidy the diagram. Moving tables changes only their positions, never the schema meaning.

**Why this priority**: Arrangement makes large diagrams readable, but the model is complete and
correct without it.

**Independent Test**: With 20 tables, pan, zoom in/out, drag a table, and run auto-layout; verify
tables do not overlap after auto-layout, and that saving before and after moving tables produces
files whose schema sections are identical and only the layout sections differ.

**Acceptance Scenarios**:

1. **Given** a canvas, **When** the user pans or zooms, **Then** the view moves smoothly and the
   grid scales with the zoom level.
2. **Given** a table, **When** the user drags it, **Then** it moves and its connected edges follow.
3. **Given** a cluttered diagram, **When** the user runs auto-layout, **Then** tables are
   rearranged with no overlaps and related tables placed near each other.
4. **Given** the user moves or auto-lays out tables, **When** the model is saved, **Then** only the
   layout section of the file changes; the schema section is unchanged.
5. **Given** the user wants to see everything, **When** they use "fit to view", **Then** all tables
   become visible.

---

### User Story 6 - Full keyboard operation (Priority: P2)

A designer who cannot or prefers not to use drag-and-drop performs every essential action with
the keyboard: create a table, add and edit columns, define keys and constraints, create a
relationship, select and move tables, navigate between tables, pan/zoom, open validation issues,
save and open.

**Why this priority**: Required by the constitution (Article VIII) and WCAG 2.2 AA; it is
delivered alongside each story rather than as a separate increment, but is called out so it can be
tested explicitly.

**Independent Test**: Using only the keyboard, from an empty model, create two tables with columns
and keys, link them with a foreign key, move one table, run validation focus on an issue, and save
the file — without using a pointing device.

**Acceptance Scenarios**:

1. **Given** focus is on the canvas, **When** the user presses the documented shortcut or activates
   the tool from the Modeling Tools panel with the keyboard, **Then** a new table is created and
   focused.
2. **Given** a selected child table, **When** the user opens the "add relationship" form from the
   keyboard and chooses the source columns, target table, and target columns from lists, **Then**
   the same foreign key is created as by drag-and-drop.
3. **Given** a selected table, **When** the user presses Shift+arrow keys, **Then** the table moves by
   one grid step per press (larger step with an additional modifier key).
4. **Given** focus on the canvas, **When** the user presses arrow keys, **Then** focus moves between
   tables in a predictable order with a visible focus indicator; the canvas is a single Tab stop, so
   Tab / Shift+Tab leave it in one keystroke, and F6 / Shift+F6 cycle between the editor's panels.

---

### Edge Cases

- Table and column names are compared case-insensitively for uniqueness (`Customer` and
  `customer` collide); column names are unique within their table.
- Names that are empty, longer than 63 bytes, or contain characters that would require quoting
  produce a validation issue (empty/over-length: error; requires quoting or is a reserved word:
  warning).
- Deleting a column that participates in a primary key, unique constraint, or foreign key (as
  source or target) asks for confirmation listing the affected constraints and relationships, then
  removes them along with the column.
- Deleting a table that other tables reference asks for confirmation listing the foreign keys that
  will be removed.
- Changing a column's data type so that an existing foreign key becomes incompatible keeps the
  foreign key but raises a validation error on it.
- Removing the unique constraint or primary key that a foreign key references raises a validation
  error on that foreign key.
- Self-referencing foreign keys (e.g. `employee.manager_id → employee.id`) are allowed and drawn as
  a loop edge.
- Multiple foreign keys between the same two tables are each drawn as separate, distinguishable
  edges.
- Composite foreign keys must have the same number of columns as the referenced key; the parent
  columns must form exactly the column set of the parent's primary key, a unique constraint, or a
  unique index (in any order, as in PostgreSQL); child and parent columns are paired in the order
  given and each pair must have compatible types.
- ON DELETE `SET NULL` on a not-nullable foreign-key column raises a validation error.
- ON DELETE or ON UPDATE `SET DEFAULT` when any child column of the foreign key has no default
  raises a validation error.
- Renaming a table or column that a foreign key uses leaves the foreign key intact, because foreign
  keys refer to IDs, not names.
- A default value outside the allowed literals and allow-listed expressions (e.g. `random()`), or one
  that does not match the column's type (e.g. `gen_random_uuid()` on an `integer` column), raises a
  validation error.
- A table with no columns, or with no primary key, raises a validation warning.
- A primary-key column cannot be nullable; marking it nullable is prevented or raises an error.
- Identity columns must be of an integer type, must be not nullable, and cannot have a default.
- Length is only offered for types that take one (e.g. `varchar`, `char`); precision/scale only
  for `numeric`/`decimal`; values out of range (e.g. scale > precision) are errors.
- Opening a very large but valid file (at the 100-table / 1,000-column target) completes without
  freezing the interface.
- Auto-layout on an empty model or a single table does nothing harmful.

## Requirements *(mandatory)*

### Functional Requirements

**Workspace and layout**

- **FR-001**: The editor MUST present a dark navy header, a left Modeling Tools panel, a central
  grid canvas, and a right Properties panel, following the SchemaForge reference design and
  design tokens.
- **FR-002**: Users MUST be able to start a new, empty model.
- **FR-003**: The editor MUST work for a single user with no sign-in and no server-side storage of
  models.
- **FR-004**: Every table, column, primary key, unique constraint, index, and foreign key MUST receive a
  stable ID when it is created. The ID MUST NOT change for the life of the element (including on
  rename, reorder, or move) and MUST NOT be reused within the model.

**Tables**

- **FR-010**: Users MUST be able to create, rename, and delete tables.
- **FR-011**: Table names MUST be unique within the model, compared case-insensitively; conflicting
  renames MUST be rejected with an explanatory message.
- **FR-012**: New tables MUST receive a default unique name and be placed without overlapping
  existing tables where space allows.
- **FR-013**: Deleting a table MUST require confirmation when it has columns or relationships, and
  MUST remove its columns, constraints, indexes, and all relationships to or from it.

**Columns**

- **FR-020**: Users MUST be able to add, rename, reorder, edit, and delete columns within a table.
- **FR-021**: Each column MUST have a name (unique within its table, case-insensitive), a
  PostgreSQL data type, optional length or precision/scale where the type supports it, a nullable
  flag, an optional default value, and an identity flag.
- **FR-022**: The editor MUST offer the PostgreSQL data types listed in Assumptions, and MUST only
  show length/precision/scale inputs for types that accept them.
- **FR-023**: Identity MUST only be allowed on integer types (`smallint`, `integer`, `bigint`);
  an identity column MUST be not nullable and MUST NOT have a default.
- **FR-024**: A default value MUST be either a literal compatible with the column's type (number,
  quoted string, date/time literal, `true`/`false`, or `NULL`) or one of the allow-listed
  expressions `now()`, `current_timestamp` (date/time types only), or `gen_random_uuid()` (`uuid`
  only). Any other expression, or a literal or expression that does not match the column's type,
  MUST raise a validation error. The editor MUST NOT execute or evaluate default values.

**Keys and constraints**

- **FR-030**: Users MUST be able to define at most one primary key per table, over one or more
  columns, with column order preserved.
- **FR-031**: Primary-key columns MUST be not nullable.
- **FR-032**: Users MUST be able to define zero or more unique constraints per table, each over one
  or more columns.
- **FR-033**: Users MUST be able to name constraints; if no name is given, a deterministic default
  name MUST be generated.

**Indexes**

- **FR-034**: Users MUST be able to create, edit, and delete zero or more indexes per table, each over
  one or more columns of that table, with column order preserved.
- **FR-035**: An index MUST have an optional unique flag; only the default (B-tree) index method is
  offered in MVP 1, with no expressions, partial (WHERE) clauses, or per-column sort options.
- **FR-036**: Indexes MUST receive a stable ID (FR-004) and follow the naming rules of FR-033; index
  names MUST be unique within the model (case-insensitive) and MUST NOT collide with constraint
  names.
- **FR-037**: Validation MUST raise a warning when an index exactly duplicates the column list of the
  table's primary key, a unique constraint, or another index. Deleting a column MUST remove it from
  any index; an index left with no columns MUST be removed, with the confirmation listing it.

**Relationships (foreign keys)**

- **FR-040**: Users MUST be able to create a foreign key from one or more columns in a child table to
  the same number of columns forming the column set of the primary key, a unique constraint, or a
  unique index in a parent table (which may be the same table).
- **FR-041**: Foreign-key creation MUST be blocked when column counts differ, when paired column
  types are incompatible, or when the target columns are not exactly the column set of a primary
  key, unique constraint, or unique index; the user MUST be told why.
- **FR-042**: Column types are compatible when they are the same base type; lengths and precisions
  need not match (see Assumptions).
- **FR-043**: Users MUST be able to set ON DELETE and ON UPDATE to `NO ACTION` (default),
  `RESTRICT`, `CASCADE`, `SET NULL`, or `SET DEFAULT`.
- **FR-044**: Users MUST be able to edit and delete existing foreign keys.
- **FR-045**: Foreign keys MUST reference their child table, parent table, and columns by ID, not by
  name; renaming a table or column MUST NOT break or change any foreign key.
- **FR-046**: An ON DELETE or ON UPDATE action of `SET DEFAULT` MUST raise a validation error when
  any of the foreign key's child columns has no default value.

**Cardinality display**

- **FR-050**: Each foreign key MUST be drawn as an edge between its child and parent tables.
- **FR-051**: Cardinality MUST be derived solely from constraints: 1:1 when the child's foreign-key
  columns form exactly the column set of the child's primary key, a unique constraint, or a unique
  index; otherwise 1:N.
- **FR-052**: The parent end MUST be shown as optional when any foreign-key column is nullable and
  mandatory otherwise.
- **FR-053**: Users MUST NOT be able to set cardinality directly; the displayed cardinality MUST
  update immediately when the underlying constraints change and MUST never contradict them.
- **FR-054**: The editor MUST NOT offer a direct many-to-many relationship; many-to-many MUST be
  modeled with an explicit junction table and two foreign keys.

**Canvas navigation and layout**

- **FR-060**: Users MUST be able to pan and zoom the canvas and fit all tables to the view.
- **FR-061**: Users MUST be able to move tables by dragging and by keyboard.
- **FR-062**: Users MUST be able to run auto-layout, which rearranges tables without overlaps and
  keeps related tables close together.
- **FR-063**: Table positions (and view state) MUST be stored separately from the schema meaning;
  moving or laying out tables MUST NOT change the schema.

**Validation**

- **FR-070**: The editor MUST validate the model continuously after every change and display an
  overall status plus a list of issues, each with a severity (error or warning), a message, and the
  affected table/column/constraint.
- **FR-071**: Activating an issue (pointer or keyboard) MUST bring the affected table into view,
  select it, and select the affected element in the Properties panel.
- **FR-072**: Validation MUST cover at least the rules listed in Edge Cases and FR-011, FR-021,
  FR-023, FR-024, FR-031, FR-036, FR-037, FR-041, FR-043, and FR-046.
- **FR-073**: Validation issues MUST NOT prevent editing or saving.

**Save and open**

- **FR-080**: Users MUST be able to save the model as a canonical JSON file on their device.
- **FR-081**: The file MUST contain a format version, the schema (tables, columns, keys,
  constraints, indexes, relationships), and a separate layout section (positions, view state).
- **FR-082**: Saving MUST be deterministic: the same model MUST produce a byte-identical file.
- **FR-083**: Opening a saved file MUST restore the model with no loss of schema or layout
  information, including element IDs (save → open → save produces an identical file).
- **FR-084**: Opening a malformed, foreign, or unsupported-version file MUST be refused with a clear
  message and MUST leave the current model unchanged.
- **FR-085**: The editor MUST warn before discarding unsaved changes (new model, open file, closing
  the page).
- **FR-087**: Changing only the view (pan, zoom) MUST NOT count as an unsaved change; the current
  view is written with the next save.
- **FR-086**: The file format MUST conform to the project's canonical schema model so that later
  features can consume it.

**Accessibility and keyboard**

- **FR-090**: Every essential action — create/rename/delete table, add/edit/delete column, define
  keys, constraints, and indexes, create/edit/delete relationship, select, move, pan, zoom, auto-layout,
  open validation issues, save, open — MUST be operable with the keyboard alone, without
  drag-and-drop.
- **FR-091**: The interface MUST meet WCAG 2.2 AA, including visible focus indicators, sufficient
  contrast, and screen-reader labels for tables, columns, relationships, and validation issues.
- **FR-092**: Keyboard shortcuts MUST be discoverable from within the editor.
- **FR-093**: Single-character shortcuts MUST be active only while the canvas has focus (never while
  typing in a field) and MUST be possible to turn off (WCAG 2.1.4).

### Key Entities

- **Model**: The whole design being edited; has a format version, a schema, and a layout. Target
  database is PostgreSQL. Every table, column, primary key, unique constraint, index, and foreign key in it
  has a stable, immutable ID (FR-004); all cross-references between elements use these IDs.
- **Table**: A named relation; has an ordered list of columns, at most one primary key, zero or
  more unique constraints, and zero or more indexes. Name is unique within the model.
- **Column**: Belongs to a table; has name, data type, optional length or precision/scale, nullable
  flag, optional default expression, and identity flag.
- **Primary Key**: Ordered set of one or more columns of one table that uniquely identifies rows;
  optional name.
- **Unique Constraint**: Ordered set of one or more columns of one table that must be unique;
  optional name.
- **Index**: Ordered set of one or more columns of one table, with an optional unique flag and
  optional name; default (B-tree) method only in MVP 1.
- **Foreign Key (Relationship)**: Links ordered child columns to the parent's primary key or unique
  columns, referring to tables and columns by ID; has ON DELETE and ON UPDATE actions and optional name. Its cardinality and optionality
  are derived, not stored.
- **Layout**: Per-table canvas positions and view state (pan/zoom); stored separately from the
  schema and carries no schema meaning.
- **Validation Issue**: Derived (not saved) record of a rule violation with severity, message, and
  a reference to the affected element.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new user can create a three-table schema with primary keys and two foreign keys in
  under 5 minutes without documentation.
- **SC-002**: 100% of saved models reopen with zero differences in schema and layout, verified by
  save → open → save producing byte-identical files across the test fixture set.
- **SC-003**: With a model of 100 tables and 1,000 columns, panning, zooming, dragging, and selecting
  respond visibly within 100 ms, and editing a column updates the canvas and validation status
  within 500 ms.
- **SC-004**: A model of 100 tables and 1,000 columns opens and is fully displayed within 3 seconds.
- **SC-005**: Auto-layout of 100 tables completes within 2 seconds and produces zero overlapping
  tables.
- **SC-006**: In every test case, the displayed cardinality matches the cardinality derived from the
  constraints (0 contradictions).
- **SC-007**: Every essential action listed in FR-090 can be completed using only the keyboard, and
  an accessibility audit reports zero WCAG 2.2 AA failures.
- **SC-008**: Activating a validation issue brings the affected element into view and selects it in
  100% of test cases.

## Traceability to Product Specification

Requirement IDs in this spec are **feature-scoped** (they belong to feature 001). Product-level IDs
from *SchemaForge Project Initiation and Specification v1.0* are written as `PRD-FR-xxx` to avoid
collisions.

| Product requirement | Covered here by | Coverage |
|---|---|---|
| PRD-FR-002 Canvas | FR-060 – FR-063, US-5 | Full |
| PRD-FR-003 Tables | FR-010 – FR-013, US-1 | Full |
| PRD-FR-004 Columns (incl. stable ID) | FR-004, FR-020 – FR-024 | Full |
| PRD-FR-005 Keys | FR-030 – FR-033 | Full |
| PRD-FR-006 Foreign keys | FR-040 – FR-046, US-2 | Full |
| PRD-FR-007 Relations | FR-050 – FR-054 | Full |
| PRD-FR-008 Indexes | FR-034 – FR-037 | Full (B-tree, column-list indexes only) |
| PRD-FR-009 Validation | FR-070 – FR-073, US-4 | Full for model rules; SQL-level checks belong to the schema-engine feature |
| PRD-FR-012 Import/export | FR-080 – FR-087, US-3 | Partial: canonical JSON round-trip, and PostgreSQL SQL import since feature 007 (`specs/007-sql-import`); SVG/PNG export is deferred |
| PRD-FR-001, -010, -011, -013 – -016 | — | Out of scope for this feature |

## Assumptions

- **Users**: A single designer familiar with relational concepts (tables, keys, foreign keys) using
  a current desktop browser with a keyboard; mobile and touch-first use are out of scope for MVP 1.
- **Out of scope** (per input): authentication, server-side project storage, SQL import, SQL
  execution, collaboration, and SQL dialects other than PostgreSQL.
- **Also out of scope for this feature** (not mentioned in input; candidates for later specs): SQL
  DDL export, non-B-tree, expression, and partial indexes, check constraints, views, enums and
  other user-defined types, multiple schemas/namespaces, table/column comments, and autosave.
  All tables belong to a single default schema.
- **Data types offered**: `smallint`, `integer`, `bigint`, `numeric(p,s)`, `decimal(p,s)`, `real`,
  `double precision`, `boolean`, `char(n)`, `varchar(n)`, `text`, `date`, `time`, `timestamp`,
  `timestamptz`, `interval`, `uuid`, `json`, `jsonb`, `bytea`.
- **Type compatibility for foreign keys**: same base type; `numeric` and `decimal` are treated as
  the same type; differing lengths/precisions are allowed. Cross-type references (e.g. `integer` →
  `bigint`) are blocked in MVP 1 for simplicity.
- **Known limitation — no undo/redo**: MVP 1 has no undo or redo. Destructive actions are guarded by
  confirmation prompts (FR-013 and column deletion in Edge Cases); users recover from mistakes by
  editing again or reopening a saved file.
- **Default values**: limited to type-compatible literals and the allow-list in FR-024 for MVP 1;
  arbitrary expressions are deferred to a later spec.
- **Identity**: generated "by default" semantics; the generation mode is not user-configurable in
  MVP 1.
- **Name rules**: follow PostgreSQL identifier limits (63 bytes); names are stored as entered and
  compared case-insensitively.
- **Saving**: the file is saved and opened through the browser's standard file save/open mechanism;
  where direct save-to-same-file is unavailable, saving downloads a new file.
- **Canonical format**: the file conforms to the project's canonical schema model
  (`canonical-schema.v1`) defined in `packages/contracts`; defining that contract is part of
  planning for this feature.
- **Performance targets** are measured on a typical developer laptop.
