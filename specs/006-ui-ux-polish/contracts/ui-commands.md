# Contract: commands and shortcuts (additions and changes)

Extends `specs/001-visual-schema-editor/contracts/ui-commands.md`. Every existing command, shortcut
and keyboard path is kept (FR-050) except where a row below says **changed**. Every command is in
the command palette (Mod+K) and lists its shortcut there; `Mod` is Ctrl on Windows and Linux and ⌘
on macOS.

## New commands

| Command ID | Title | Shortcut | Other access | Enabled when | Requirements |
| --- | --- | --- | --- | --- | --- |
| `model.undo` | Undo | `Mod+Z` | Editor bar button; palette | `past` not empty and not read-only | FR-010 – FR-015 |
| `model.redo` | Redo | `Mod+Shift+Z`; `Ctrl+Y` (Windows, Linux) | Editor bar button; palette | `future` not empty and not read-only | FR-010 – FR-015 |
| `column.add` (new access) | Add column | — | Modeling Tools "Add Column"; Enter in a column name (below) | a table is selected or focused, not read-only | FR-018, FR-025 |
| `nodes.search` | Search nodes | `Mod+Shift+F` | Modeling Tools "Search Nodes" | the model has at least one table | FR-025, FR-026 |
| `table.moveDialog` | Move table… | — | Table menu "Move…" | a table is focused or selected, not read-only | FR-041 |
| `relationship.createFrom` | Add relationship… | — | Table menu and column menu (prefilled source) | the model has at least two tables, not read-only | FR-021 |
| `nav.projects` | Go to projects | — | Header "Projects"; breadcrumb "Projects" | signed in | FR-003, FR-004 |

`model.undo` and `model.redo` have `yieldToTextEntry: true`: while focus is in an editable element,
their shortcuts are left to the browser's own text undo (FR-014; research R3). All other Mod
shortcuts keep today's behaviour in text fields.

`Mod+Shift+F` is unused today (checked against `src/app/register*.ts` and `canvasKeyboard.ts`).

## Changed

| Command ID | Shortcut | Before | After | Requirements |
| --- | --- | --- | --- | --- |
| `table.rename` | `F2` | moves focus to the properties panel's name field | edits the focused table's name in place on the canvas; the panel field still works | FR-016 |
| (new keyboard path) | `F2` on a focused column | — | edits the column's name in place | FR-017 |
| (new keyboard path) | `Enter` in a column name field | commits the name | commits the name **and** adds a column after it, focused; `Escape` on a new, empty column removes it | FR-018 |

## In-place editing (canvas)

- Start: double-click a table's or column's name, or F2 on it.
- Field: an input with the current name selected, labelled "Table name" or "Column name of
  <table>", with the same validation messages as the properties panel (`aria-invalid`,
  `aria-describedby`).
- Enter or leaving the field: commit (one history entry; FR-020). Escape: cancel and restore focus to
  the table or column.
- Pointer events in the field don't drag or pan the canvas.

## Type picker (column type)

WAI-ARIA 1.2 combobox: a text input with `role="combobox"`, `aria-expanded`, `aria-controls` a
listbox; typing filters the types (substring, case-insensitive), Down/Up move the active option,
Enter chooses, Escape closes and keeps the old value, Tab chooses nothing. The chosen type is one
history entry (FR-019).

## Announcements (polite live region)

| Event | Text |
| --- | --- |
| undo | "Undid: <label>" |
| redo | "Redid: <label>" |
| nothing to undo or redo (shortcut pressed) | "Nothing to undo" / "Nothing to redo" |
| relationship created | "Relationship <child> → <parent> created" |
| dashboard search | "<n> projects match" / "No projects match" |
