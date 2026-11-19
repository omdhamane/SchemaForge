# Contract: Editor commands and keyboard access (FR-090 – FR-092, US-6)

Every essential action is a **command** with a stable ID. Each command is reachable from (a) a
visible control (Modeling Tools panel, Properties panel, header), (b) the command palette
(`Ctrl/Cmd+K`), and (c) where listed, a shortcut. No essential action requires drag-and-drop.
Shortcuts are shown in the shortcuts dialog (`?`) and in control tooltips/aria-keyshortcuts.
Shortcuts that would clash with text entry are inactive while focus is in an input.

**Single-character shortcuts** (`T`, `C`, `R`, `+`, `-`, `0`, `?`) are active **only while the
canvas has focus**, and can be turned off with `settings.singleKeyShortcuts` (WCAG 2.1.4,
FR-093). Modifier-based shortcuts and the command palette always remain available.

**Focus model**: the canvas is a **single Tab stop** (roving tabindex). Inside it, arrow keys move
focus between tables; `Shift+Arrow` moves the focused table. `Tab`/`Shift+Tab` always leave the
canvas in one keystroke, and `F6`/`Shift+F6` cycle between regions (header, Modeling Tools, canvas,
Properties, issues list).

| Command ID | Action | Shortcut | Non-drag path | Spec |
|---|---|---|---|---|
| `model.new` | New model (guarded if dirty) | `Ctrl/Cmd+Alt+N` | Header menu | FR-002, FR-085 |
| `model.open` | Open file (guarded if dirty) | `Ctrl/Cmd+O` | Header menu | FR-084 |
| `model.save` | Save (re-write handle if available) | `Ctrl/Cmd+S` | Header button | FR-080 |
| `model.saveAs` | Save as new file | `Ctrl/Cmd+Shift+S` | Header menu | FR-080 |
| `sql.generate` | Generate PostgreSQL SQL (preview, copy, download), *added by feature 003* | `Ctrl/Cmd+Alt+G` | Header button, palette | 003 FR-001 |
| `table.create` | Create table, select + focus its name field | `T` | Modeling Tools button | FR-010/012 |
| `table.rename` | Rename selected table: in place on the canvas, or the focused column's name if a column row has focus (changed by feature 006, see `specs/006-ui-ux-polish/contracts/ui-commands.md`) | `F2` | Properties name field; double-click the name on the canvas | FR-010/011; 006 FR-016, FR-017 |
| `table.delete` | Delete selected table (confirm) | `Delete` | Properties / context menu | FR-013 |
| `table.move` | Move selected table one grid step | `Shift+Arrow` (`Ctrl/Cmd+Shift+Arrow` = 4 steps) | Properties X/Y fields | FR-061 |
| `column.add` | Add column to selected table, focus its name | `C` | Properties "Add column"; Enter in a column name adds the next column after it, and Escape on that new, untouched column removes it (feature 006, FR-018) | FR-020; 006 FR-018 |
| `column.edit` | Edit name/type/length/precision/scale/nullable/default/identity | — | Properties column row | FR-021–024 |
| `column.reorder` | Move column up/down | `Alt+↑ / Alt+↓` | Properties up/down buttons | FR-020 |
| `column.delete` | Delete column (confirm if referenced) | `Delete` in column row | Properties | Edge Cases |
| `pk.set` | Set PK columns (ordered) | — | Properties "Keys" section | FR-030/031 |
| `unique.add/edit/delete` | Manage unique constraints | — | Properties "Keys" section | FR-032/033 |
| `index.add/edit/delete` | Manage indexes | — | Properties "Indexes" section | FR-034–037 |
| `fk.create` | Create FK via form: child columns → parent table → parent key → actions | `R` | Modeling Tools "Relationship" (also drag handle-to-handle) | FR-040–043 |
| `fk.edit/delete` | Edit/delete selected FK | `Delete` on selected edge | Properties (FK selected via table's relationship list) | FR-044 |
| `canvas.focusNext/Prev` | Move focus between tables (stable order: lowercase name, then exact name, then ID — e.g. `address`, `customer`, `Order`) | `→`/`↓` next, `←`/`↑` previous, `Home`/`End` first/last (canvas focused) | Table list in command palette | US-6 #4 |
| `region.next/prev` | Move focus to the next/previous editor region | `F6` / `Shift+F6` | `Tab` | US-6 #4 |
| `settings.singleKeyShortcuts` | Turn single-character shortcuts on/off (session setting) | — | Shortcuts dialog toggle | FR-093 |
| `canvas.pan` | Pan the view | `Ctrl/Cmd+Arrow` (canvas focused) | Scrollbars/minimap | FR-060 |
| `canvas.zoomIn/Out/Reset` | Zoom | `+` / `-` / `0` | Zoom buttons | FR-060 |
| `canvas.fitView` | Fit all tables | `Shift+1` | Zoom controls | FR-060 |
| `layout.auto` | Run auto-layout | `Shift+L` | Modeling Tools button | FR-062 |
| `validation.openPanel` | Focus the issues list | `Ctrl/Cmd+Shift+M` | Status badge in header | FR-070 |
| `validation.focusIssue` | Bring target into view, select it, open in Properties | `Enter` on issue | Click issue | FR-071 |
| `help.shortcuts` | Show shortcuts dialog | `?` | Header help button | FR-092 |

## Accessibility requirements per surface

- Canvas: one Tab stop; the focused table holds `tabindex="0"`, all others `-1`.
- Canvas tables: `role="group"` with accessible name "Table customer, 4 columns, primary key id";
  columns listed as a list; relationships exposed in each table's Properties "Relationships" list
  and announced as "order.customer_id references customer.id, one-to-many, mandatory".
- Focus is always visible (gold ring on navy, navy ring on light surfaces; ≥ 3:1) and never
  hidden behind panels (WCAG 2.4.11); focused tables are scrolled into view.
- Validation status changes are announced through a polite live region (count only, debounced).
- Confirmation dialogs trap focus and return it to the invoking element.
