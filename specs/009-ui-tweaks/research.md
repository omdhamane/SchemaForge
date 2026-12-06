# Research: UI tweaks bundle

## R1 — SF-V004 without the case check

- **Decision**: the warning uses its own pattern, `^[A-Za-z_][A-Za-z0-9_$]*$` (ASCII only; the
  Python version uses `fullmatch`). A name gets SF-V004 when its lowercase form is a reserved
  keyword ("reserved word" message), or else when it doesn't match the pattern (message
  `… needs quoting (use letters, digits, _)`). The existing guards stay: blank, too long, or
  containing NUL means no SF-V004. The engine's `needs_quoting` (used by `sqlgen/quote.py`) is
  **not** changed, so `Customer` is still written as `"Customer"` (FR-005).
- **Rationale**: PostgreSQL folds unquoted names to lowercase. SchemaForge always quotes them, so
  case is only a quoting concern, not a user problem. Keeping the generator's rule separate means
  the golden SQL fixtures don't change.
- **Alternatives**: changing `PLAIN_IDENTIFIER` everywhere (rejected: generated SQL would fold
  `Customer` to `customer`, a behavior change); dropping the "needs quoting" branch entirely
  (rejected: the spec keeps it for special characters).
- **Contract impact**: changes the SF-V004 row of `specs/001-visual-schema-editor/contracts/validation-rules.md`,
  so it needs ADR-0015 (Constitution I.4). Fixtures: `v004-needs-quoting.expected.json` loses
  the `Customer` table hit. The new `v004-mixed-case.json` covers `Customer`, `firstName`
  (no hit), `Order` (reserved), `Café` and `2fa` (needs quoting).

## R2 — Canvas tooltip

- **Decision**: one custom `CanvasTooltip` element (`role="tooltip"`, a stable id), rendered once
  in the canvas region and positioned with `position: fixed` next to the trigger's bounding
  rectangle, kept inside the viewport. A small zustand store holds
  `{ kind, id, anchor: Element } | null`. Triggers:
  - table: the node (`[data-table-id]`) on focus; its header on hover;
  - column: the column row on hover and on focus;
  - relationship: the edge `<g>` on hover; on focus (the edge group gets `tabIndex=-1`, so it is
    focusable when clicked or moved to programmatically, without becoming a Tab stop).
  Hover opens after 500 ms; focus opens at once. Pointer leave closes after a 150 ms grace, which
  is cancelled while the pointer is over the tooltip (SC 1.4.13 "hoverable"). Blur closes it. Esc
  is handled in a capture-phase document listener: it closes the tooltip and stops the event, so
  selection and focus don't change (FR-007). A drag (pointerdown on the canvas) closes it and
  suppresses it until pointerup. While open, the trigger has `aria-describedby` set to the
  tooltip id.
- **Keyboard parity**: the canvas keeps its single Tab stop (tables). The table tooltip also lists
  the table's relationships (name and summary), so keyboard users get relationship details through
  table focus. Column and relationship tooltips also open whenever those elements get focus.
- **Content**: built from the live model by pure functions in `app/canvasTooltip.ts`. Cardinality
  text reuses `relationshipSummary` (Constitution VIII.4).
- **Alternatives**: Radix Tooltip (rejected: nested triggers (column inside table) open together,
  and controlled positioning over SVG `<g>` triggers needs the same store anyway); the native
  `title` attribute (rejected: no keyboard access, no Esc, not hoverable). The edge's existing
  `<title>` is removed so two tooltips don't show at once; the accessible name on the edge
  wrapper stays.

## R3 — Minimap size

- **Decision**: `style={{ width: 120, height: 90 }}` on `<MiniMap>`. React Flow 12 reads its SVG
  size from `style.width` / `style.height` (defaults 200 × 150).
- **Alternatives**: a CSS override of `.react-flow__minimap svg` (rejected: the viewBox is computed
  from the props, so CSS alone would distort it).

## R4 — Collapsible side panels

- **Decision**: a `panels` store (`modelingTools`, `properties`: `"expanded" | "collapsed"`),
  saved in the existing per-user preferences under `panels`. A collapsed panel renders as a
  40 px strip with only the toggle button. Its content stays mounted with the `hidden` attribute,
  so state is kept and ids still resolve. The toggle is the same element in both states, so focus
  stays on it. It has `aria-expanded`, `aria-controls` and the name "Collapse/Expand Modeling
  Tools" (or "… Properties"). `focusLater` calls `openPanelOf(element)` before
  `openSectionOf`, so a command that focuses a field inside a collapsed panel expands it first
  (no keyboard path is lost).
- **Alternatives**: unmounting content (rejected: loses the focus targets used by commands);
  session-only state (rejected by clarification Q2).

## R5 — "Project" → "Schema" wording

- **Decision**: change user-facing string literals and JSX text in `apps/web/src`: headings,
  buttons, menu items, labels, aria-labels, titles, toasts, dialogs, document titles. Keep code
  identifiers, routes (`/projects/...`), API paths, contract fields (`projectId`), storage keys,
  comments and docs. Tests that assert on old text are updated.
- **Method**: grep for `Project`/`project` inside string literals and JSX text, and review each
  hit by hand (error messages from the API are mapped in the client, so they are covered too).
