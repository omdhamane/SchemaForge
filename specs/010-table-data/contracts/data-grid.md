# Contract: data grid (editor UI)

## 1. Opening

| Command | Title | Where |
| --- | --- | --- |
| `data.edit` | Edit data… | table menu, Properties panel (table section, "Edit data (n rows)"), palette |
| `data.checkInSandbox` | Check data in sandbox | grid toolbar, palette; enabled for server projects |

The grid opens in a dialog named "Data of <table>", focused on the first cell (or Add row when
there are no rows).

## 2. Layout

- Toolbar: **Add row**, **Delete row**, **Set NULL**, **Use default**, **Check data in sandbox**,
  the row count (`n of 1,000 rows`) and the problem count.
- Grid: `role="grid"`, `aria-rowcount`, `aria-colcount`, label "Rows of <table>". Header row:
  column name, type, `PK`/`FK`/`NN` markers. First column: row number (row header).
- Cell text: the value; `NULL` (italic, muted) for NULL; `default` (muted) when not set. A cell
  with a problem has `aria-invalid="true"`, a red border and `aria-describedby` pointing to its
  messages.
- Below the grid: the problems list ("Row 3, email: Longer than 50 characters."), each a button
  that focuses the cell.

## 3. Keyboard

| Key | Action |
| --- | --- |
| Arrows, Home/End, Ctrl+Home/End, PageUp/PageDown | move the active cell |
| Enter or F2, or typing a character | edit (typing replaces the value) |
| Enter / Tab / Shift+Tab (editing) | commit and move down / right / left |
| Escape (editing) | cancel |
| Delete | Set NULL on the active cell |
| Ctrl+Delete | delete the active row |
| Ctrl+Enter | add a row after the active row |
| Ctrl+V | paste (§4) |
| Escape (not editing) | close the dialog |

## 4. Paste

`text/plain` parsed as tab-separated values: rows by line break, fields by tab, a field in
double quotes may hold tabs, line breaks and `""`. A trailing line break is ignored. Empty field
→ NULL. Fills from the active cell; adds rows (up to 1,000, else refused); extra columns are
left out with a polite message. One command, one undo step.

## 5. Cell editors

| Type | Editor |
| --- | --- |
| boolean | select: true, false |
| date | `input type="date"` (value `YYYY-MM-DD`) |
| json, jsonb | textarea (Enter adds a line; Ctrl+Enter commits) |
| integers, numeric, real, double | text input, `inputmode="decimal"` |
| others | text input |
