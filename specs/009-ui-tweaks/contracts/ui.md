# UI contract: UI tweaks bundle

## Canvas tooltip (FR-006 – FR-008)

- One element: `#canvas-tooltip`, `role="tooltip"`, `data-tooltip-kind="table|column|relationship"`.
- While open, the trigger has `aria-describedby="canvas-tooltip"`.
- Open: hover for 500 ms (table header, column row, relationship line); focus opens immediately
  (table node, column row, relationship group).
- Close: Esc (selection and focus unchanged), blur, pointer leave (150 ms grace; moving onto the
  tooltip keeps it open), pointerdown on the canvas (drag start).

| Kind | Content (one line each) |
| --- | --- |
| table | name; `N columns`; `Primary key: a, b` or `No primary key`; `N relationships`, then up to 5 relationship summaries |
| column | name; data type (`formatDataType`); `NOT NULL` or `Nullable`; `Primary key` if in PK; `Foreign key → parent.column` for each FK it belongs to; `Identity` if set |
| relationship | `child (cols) → parent (cols)`; `relationshipSummary` text or `Broken relationship`; `On delete: X · On update: Y`; the FK name if explicit |

## Panel toggles (FR-010)

- Left: button name "Collapse Modeling Tools" / "Expand Modeling Tools"; right: "Collapse
  Properties" / "Expand Properties". `aria-expanded`, `aria-controls` = panel content id.
- `data-panel-id="modelingTools|properties"` and `data-collapsed` on the `<aside>`.
- Collapsed width: 40 px (`w-10`); content has `hidden`.

## Minimap (FR-009)

- `.react-flow__minimap svg` is 120 × 90 CSS px.

## Wording (FR-011)

- No user-facing text contains "Project"/"project"; "Schema"/"schema" is used instead, keeping
  plural and capitalization.
