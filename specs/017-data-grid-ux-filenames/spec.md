# Feature Specification: Data grid selection, undo and toolbar; schema-named downloads

- **Feature Branch**: `017-data-grid-ux-filenames`
- **Created**: 2026-12-24
- **Status**: Draft
- **Input**: "1) Data editor grid: a checkbox column with select all, click, Shift+click range and
  Ctrl+click; a selection bar showing 'N selected' with 'Delete selected' (confirmation with the
  count) and 'Clear'; keyboard: Space toggles the row, Ctrl+A selects all, Delete with a selection
  asks to delete those rows. Undo/Redo buttons and Ctrl+Z / Ctrl+Shift+Z inside the dialog, using
  the existing model history (multi-row delete is one undo step). Professional toolbar … 2) Every
  download (schema file, SQL, SVG/PNG, OpenAPI, CSV) defaults to the schema name as the file name:
  sanitized for Windows (remove \/:*?"<>|, trim, max 100 chars), falling back to 'schema', with the
  right extension; the browser's Save dialog still allows renaming. Keep CSP, keyboard access, WCAG
  2.2 AA."

## Context

- The data grid (features 010/011/015) edits one table's rows. Only the active row can be deleted;
  undo/redo exist in the editor (Ctrl+Z) but nothing in the dialog shows them.
- Download names differ per export: images use the file/project name or `untitled`, SQL uses the
  file name or `untitled.sql`, OpenAPI uses `schemaforge-api-r<rev>.openapi.json`, a new model saves
  as `untitled.schemaforge.json`. There is no CSV export today.

## Clarifications

### Session 2026-12-24

- Q: What is "the schema name"? → A: **The open document's name**: the server project's name, else
  the local file name without `.schemaforge.json` / `.json` (recommended; the model has no separate
  name field).
- Q: There is no CSV download today — add one? → A: **Yes: "Export CSV" in the grid's More menu**,
  exporting the open table's rows with a header row, named `<schema>.csv` (recommended).
- Q: Does the selection survive edits? → A: **Selection is by row identity**; rows that disappear
  (delete, undo) drop out of it; it clears when the grid closes or switches table (recommended).
- Q: Does Delete without a selection still set the active cell to NULL? → A: **Yes** (recommended;
  keeps feature 010 behaviour). Ctrl+Delete still deletes the active row.
- Q: Ctrl+Y for redo? → A: **Yes, as an alias of Ctrl+Shift+Z** (recommended; Windows habit).

## User Scenarios & Testing

### User Story 1 — Select and delete many rows (P1)

**Acceptance Scenarios**

1. Given a table with rows, when the user ticks the header checkbox, then all rows are selected and
   the bar says "N selected".
2. Given row 2 is selected, when the user Shift+clicks row 5's checkbox, then rows 2–5 are selected;
   Ctrl+click toggles one row without clearing others; a plain click on a checkbox toggles that row.
3. Given rows are selected, when the user presses Delete (or "Delete selected"), then a confirmation
   names the count ("Delete 3 rows?"); confirming deletes them in one step; cancelling keeps them.
4. Space toggles the active row's selection, Ctrl+A selects all rows, "Clear" empties the selection.

### User Story 2 — Undo and redo in the grid (P1)

1. After deleting 3 selected rows, one Undo (button or Ctrl+Z) restores all 3; Redo (button,
   Ctrl+Shift+Z or Ctrl+Y) deletes them again.
2. Undo/Redo buttons are disabled when there is nothing to undo/redo; their names say what happens.

### User Story 3 — A clear toolbar (P2)

1. Left: Add row, Delete selected, Undo, Redo (icon + label). A "More" menu holds Set NULL, Use
   default, Import CSV, Generate sample rows, Export CSV. Right: "Check data in sandbox" as the
   primary button.
2. The header row stays visible while scrolling, rows are zebra-striped, focus is always visible,
   and every control is reachable by keyboard.

### User Story 4 — Downloads named after the schema (P1)

1. With schema "Shop: Orders/2026", downloads default to `Shop Orders2026.sql`, `.svg`, `.png`,
   `.openapi.json`, `.csv`, and the schema file to `Shop Orders2026.schemaforge.json`.
2. A never-saved local model downloads as `schema.<ext>`.
3. The browser's or system Save dialog still lets the user rename (we only suggest a name).

### Edge Cases

- A name of only forbidden characters/spaces → `schema`. Names over 100 chars are cut to 100 and
  trimmed again. Control characters are removed. Trailing dots are removed (Windows refuses them).
- Selection with 0 rows: select-all is unchecked and disabled. Partial selection shows a mixed
  header checkbox.
- Deleting while a cell is being edited is not possible (keys go to the editor).

## Requirements

- **FR-001**: The grid MUST have a first column of row checkboxes with an accessible name per row
  and a header "Select all rows" checkbox (checked / mixed / unchecked).
- **FR-002**: Click toggles; Shift+click selects the range from the last clicked row; Ctrl/Cmd+click
  toggles without clearing.
- **FR-003**: When ≥1 row is selected, a selection bar shows "N selected", "Delete selected" and
  "Clear"; the count is announced politely.
- **FR-004**: "Delete selected" and Delete-with-selection MUST ask for confirmation stating the count
  and delete all selected rows as one undoable change.
- **FR-005**: Space toggles the active row; Ctrl/Cmd+A selects all rows (while the grid has focus).
- **FR-006**: Undo/Redo buttons and Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y inside the dialog MUST use
  the editor's existing history; disabled when unavailable or read-only.
- **FR-007**: Toolbar layout per US3; buttons show an icon and a text label; colours come from design
  tokens; the header is sticky; rows alternate background; focus indicators meet WCAG 2.2 AA.
- **FR-008**: "Export CSV" downloads the open table's rows (header + values; NULL and default as
  empty) as UTF-8.
- **FR-009**: Every download (schema file, SQL, SVG, PNG, OpenAPI, CSV) MUST default to the schema
  name sanitized as: remove `\ / : * ? " < > |` and control characters, trim whitespace and trailing
  dots, cut to 100 characters and trim again; empty → `schema`; then append the extension.
- **FR-010**: No new CSP exceptions; no inline styles.

## Success Criteria

- **SC-001**: Deleting 10 chosen rows takes ≤ 3 actions (select range, Delete, confirm) and 1 undo.
- **SC-002**: 100% of download kinds use the sanitized schema name (unit + e2e checks).
- **SC-003**: Automated accessibility checks on the grid report no violations.

## Assumptions

- Selection lives in the grid's UI state, not the model, and is never saved.
- The "Delete row" button is replaced by "Delete selected"; Ctrl+Delete still deletes the active row.
