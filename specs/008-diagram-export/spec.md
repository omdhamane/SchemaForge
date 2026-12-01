# Feature Specification: Diagram export (SVG and PNG)

**Feature Branch**: `008-diagram-export`

**Created**: 2026-12-02

**Status**: Draft

**Input**: User description: "Export the diagram as SVG and PNG (MVP 2.1). Export the whole diagram or the current view; PNG at 1x/2x scale with a white or transparent background; files named after the model or project. It must work fully in the browser under the strict CSP (no unsafe-inline, no eval, no external fonts or URLs), match what is on screen (tables, columns, PK/FK badges, relationship edges with cardinality), contain no hidden data, and be reachable by keyboard and the command palette. Large models (100 tables) export within 3 s. Out of scope: PDF, server-side rendering."

## Context

What exists today that this feature builds on:

- **The canvas** (features 001 and 006) draws each table as a 256 px wide card: a navy header with
  the table name, one row per column with a key icon for primary-key columns, the column name, its
  type in muted monospace text, and amber PK / FK badges. Relationships are curves from the child
  table to the parent table with crow's-foot markers: "many" or "one" at the child end, "mandatory"
  or "optional" at the parent end; a broken relationship is dashed. Self-references loop over the
  table, and parallel relationships between the same two tables are offset. Only tables in or near
  the viewport are rendered, so the page never holds every table of a large model at once.
- **The model** holds every table's position (layout) and the saved viewport. The editor knows the
  model's file name (local files, `<name>.schemaforge.json`) or, signed in, the project's name.
  Generate SQL already names its download after the model (`<name>.sql`, `untitled.sql`).
- **The strict Content-Security-Policy** (feature 002, `apps/web/security/policy.json`): scripts,
  styles and fonts only from the app's own origin, images from the app or `data:`, no
  `unsafe-inline`, no `unsafe-eval`. The Geist font is bundled with the app.
- **Commands** (feature 006): every action is a registered command, reachable from the menus, the
  command palette (Ctrl/Cmd+K) and, for some, a keyboard shortcut; the keyboard-shortcuts help
  lists them.
- There is no way to get a picture of the diagram except a screenshot, which misses off-screen
  tables and includes the editor's own controls.

## Clarifications

### Session 2026-12-02

- Q: Which text font should an exported SVG ask for, given that the file may be opened where the
  app's font isn't installed? → A: The app's font name first, then common sans-serif and monospace
  fallbacks; the font itself is not embedded (smaller file, nothing beyond what is drawn). PNG
  always uses the app's font, since it is drawn in the browser.
- Q: What does "the current view" include when tables are only partly visible? → A: Exactly the
  visible canvas area at the current zoom, cropped at its edges (like a screenshot of the canvas
  without the editor's controls, minimap or selection).
- Q: How are selection, focus, validation highlights and search highlights shown in an export? →
  A: Not at all: an export always shows the diagram in its neutral state, whatever is selected or
  highlighted on screen.
- Q: Is there a size limit for PNG? → A: Yes: at most 16,384 px on either side and 100 million
  pixels in total (what browsers reliably support). A larger PNG is refused with a message that
  suggests 1x, the current view, or SVG; SVG has no such limit.
- Q: Where do the export options live, and are they remembered? → A: One "Export image" dialog
  (format, area, scale, background), opened from the File menu, the command palette or Ctrl/Cmd+Alt+E;
  the last choices are remembered in the browser for the next export.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Export the whole diagram as SVG (Priority: P1)

A user wants the complete diagram as a sharp, scalable picture for documentation. They open
"Export image", keep SVG and "Whole diagram", and confirm; an SVG file named after the model is
downloaded. Opened in a browser or an image viewer, it shows every table, column, badge and
relationship as on the canvas, including tables that were off-screen.

**Why this priority**: The whole diagram as a vector file is the most common need (README, wiki,
design reviews) and the base every other option builds on.

**Independent Test**: Open a model with tables outside the viewport, export SVG / whole diagram,
and compare the file with the canvas: same tables, columns, types, badges, relationship markers.

**Acceptance Scenarios**:

1. **Given** a model with 3 tables and 2 relationships, **When** the user exports SVG of the whole
   diagram, **Then** a file `<model name>.svg` is downloaded that shows the 3 tables with their
   columns, types and PK/FK badges and the 2 relationships with their cardinality markers, framed
   with a margin around the diagram.
2. **Given** tables far outside the current viewport, **When** the user exports the whole diagram,
   **Then** those tables are in the file, at their positions relative to the others.
3. **Given** a selected table and a highlighted validation issue, **When** the user exports,
   **Then** the file shows neither the selection nor the highlight.
4. **Given** an empty model, **When** the user opens "Export image", **Then** export is not
   offered: the dialog says there is nothing to export yet.

---

### User Story 2 - Export a PNG at 1x or 2x, white or transparent (Priority: P1)

A user wants a bitmap for a slide or a chat message. They choose PNG, a scale (1x or 2x) and a
background (white or transparent); a PNG file is downloaded.

**Why this priority**: Many destinations (slides, chats, issue trackers) accept bitmaps only.

**Independent Test**: Export PNG at 1x and 2x with each background; check the pixel size (2x is
twice 1x on each side) and the background pixels (opaque white or fully transparent).

**Acceptance Scenarios**:

1. **Given** a model, **When** the user exports PNG at 1x, **Then** a `<model name>.png` is
   downloaded whose size in pixels equals the exported area in canvas units.
2. **Given** the same model, **When** the user exports PNG at 2x, **Then** the image is exactly
   twice as wide and twice as high, with the same content.
3. **Given** background "Transparent", **When** the PNG is exported, **Then** the pixels outside
   the tables and lines are fully transparent; with "White", they are opaque white. Table cards
   are always opaque.
4. **Given** a PNG that would exceed the size limit, **When** the user confirms, **Then** nothing
   is downloaded and the dialog explains why and what to choose instead.

---

### User Story 3 - Export just the current view (Priority: P2)

A user has zoomed in on one part of a large diagram and wants exactly that part. They choose
"Current view"; the export shows what the canvas shows at the current zoom, without the editor's
controls, minimap or attribution.

**Why this priority**: Useful for large models, but the whole diagram covers most needs.

**Independent Test**: Pan and zoom to a part of the diagram, export the current view as PNG 1x,
and compare it with the canvas area: same tables, cropped at the same edges, nothing else.

**Acceptance Scenarios**:

1. **Given** a zoomed and panned canvas, **When** the user exports the current view as PNG 1x,
   **Then** the image is the size of the visible canvas area in screen pixels and shows the same
   tables and lines at the same places, cropped at its edges.
2. **Given** the current view as SVG, **When** it is exported, **Then** it shows the same area,
   scalable, and holds only the tables and relationships that are at least partly visible.
3. **Given** a view that shows no table, **When** the user exports the current view, **Then** the
   file is produced (an empty background); the dialog says that the view holds no table.

---

### User Story 4 - Keyboard, command palette and naming (Priority: P2)

A keyboard user opens the export from the command palette or Ctrl/Cmd+Alt+E, sets every option
with the keyboard and confirms. Files are named after the model or project.

**Why this priority**: Constitution and WCAG 2.2 AA: every action works by keyboard; consistent
naming avoids "untitled (3).png" clutter.

**Independent Test**: With the keyboard only, open the palette, run "Export image…", change
format, area, scale and background, and export; check the file name for a local file, an unsaved
model and a server project.

**Acceptance Scenarios**:

1. **Given** the editor, **When** the user presses Ctrl/Cmd+Alt+E or runs "Export image…" from the
   command palette or the File menu, **Then** the Export image dialog opens with focus on its
   first option.
2. **Given** the dialog, **When** the user moves with Tab and the arrow keys, **Then** every option
   and the Export and Cancel buttons can be reached and changed, Escape closes it, and focus
   returns to where it was.
3. **Given** a local model saved as `shop.schemaforge.json`, **When** exported, **Then** the file
   is `shop.svg` or `shop.png`; **given** a server project "Online Shop", **then**
   `Online Shop.svg` / `.png`; **given** a never-saved model, **then** `untitled.svg` / `.png`.
4. **Given** a successful export, **When** the file is downloaded, **Then** a polite announcement
   says what was exported (format, area, file name).

---

### Edge Cases

- **Very long names** (table, column, type): drawn cut with an ellipsis exactly as on screen; the
  full text is not hidden in the file (FR-031).
- **Characters needing escaping** (`<`, `&`, quotes) and any Unicode in names: drawn correctly; the
  SVG stays well-formed.
- **Broken relationships** (a missing column or table reference): drawn dashed, as on screen; one
  to a missing table is not drawn, as on screen.
- **Self-references and parallel relationships**: drawn with the same loop and offsets as on
  screen.
- **A table without columns**: drawn with its "No columns" line.
- **Tables with no saved position**: drawn where the canvas places them.
- **Export while an inline name edit is open**: the export uses the model as last committed; the
  edit stays open.
- **The download is blocked or cancelled by the browser**: no error is invented; the dialog closes
  as after any download.
- **Model changes during export**: the export uses the model as it was when the user confirmed.
- **Signed out vs. signed in**: works the same; nothing is sent to a server.

## Requirements *(mandatory)*

### Functional Requirements

**Opening and options**

- **FR-001**: The editor MUST offer "Export image…" in the File menu, in the command palette and
  with Ctrl/Cmd+Alt+E, listed in the keyboard-shortcuts help.
- **FR-002**: The Export image dialog MUST offer: format (SVG, PNG); area (Whole diagram, Current
  view); for PNG only, scale (1x, 2x) and background (White, Transparent). SVG always has a
  transparent page with opaque table cards; the PNG-only options are hidden, not merely disabled,
  for SVG.
- **FR-003**: Defaults: SVG, Whole diagram, 1x, White. The last choices MUST be remembered in the
  browser (per device, no account data) and offered next time.
- **FR-004**: For an empty model (no tables) the dialog MUST say there is nothing to export and
  MUST NOT offer the Export button.

**What is drawn**

- **FR-010**: An export MUST show, for every exported table: the card with its header and name,
  each column with the key icon for primary-key columns, its name (semibold for primary-key
  columns), its type as shown on the canvas, and its PK and FK badges; "No columns" for a table
  without columns.
- **FR-011**: An export MUST show every relationship between exported tables with the canvas's
  path, crow's-foot markers for cardinality and optionality, self-reference loops, parallel
  offsets, and the dashed style for broken relationships.
- **FR-012**: Geometry MUST match the canvas: table positions, sizes, row heights and text
  truncation as rendered on screen. Tables not rendered on screen (outside the viewport) MUST be
  drawn as they would be rendered.
- **FR-013**: Colors MUST be the canvas's design tokens (navy header, white card, card border,
  amber badges, muted type text, ink lines), independent of the page's current state.
- **FR-014**: An export MUST NOT show selection, focus rings, hover states, validation or search
  highlights, connection handles, table menus, editing fields, the minimap, zoom controls,
  attribution, grid or background pattern.
- **FR-015**: Whole diagram: the area is the bounding box of all tables and relationship paths plus
  a 32-unit margin on each side, at zoom 1 (1 canvas unit = 1 px at 1x).
- **FR-016**: Current view: the area is the visible canvas region at the current pan and zoom; the
  output is the size of that region in screen pixels (times the scale for PNG). Tables and
  relationships wholly outside it MUST be left out of an SVG.

**Formats**

- **FR-020**: SVG output MUST be a standalone, well-formed SVG 1.1 document with a `viewBox` and
  `width`/`height`, using only shapes, paths and text; text MUST be real text (selectable,
  searchable), with the app's font family first and generic fallbacks.
- **FR-021**: PNG output MUST be drawn in the browser at the chosen scale, with the app's bundled
  font; White fills the background opaque white, Transparent leaves it fully transparent.
- **FR-022**: PNG MUST be refused, with a message naming the limit and suggesting 1x, Current view
  or SVG, when either side would exceed 16,384 px or the total would exceed 100,000,000 pixels.
- **FR-023**: File names MUST be `<base>.svg` / `<base>.png`, where base is the local file name
  without `.schemaforge.json` / `.json`, or the server project's name, or `untitled`. Characters
  not allowed in file names (`/ \ : * ? " < > |` and control characters) MUST be replaced by `_`.

**Security and privacy**

- **FR-030**: Export MUST run entirely in the browser under the unchanged Content-Security-Policy:
  no new policy source, no `unsafe-inline`, no `unsafe-eval`, no request to any server, no
  external font, image or URL. The policy file MUST stay unchanged.
- **FR-031**: An exported file MUST contain only what is drawn: no model JSON, IDs, comments,
  metadata, script, event handlers, links, external references, `foreignObject`, embedded fonts
  or images, and no text that is not visible (a truncated name holds only its visible part and
  the ellipsis).
- **FR-032**: SVG text MUST be escaped so that no name can break out of the text or inject markup.

**Accessibility and feedback**

- **FR-040**: The dialog MUST be fully operable by keyboard, with labelled options, visible focus,
  Escape to close and focus returned to the trigger; it MUST meet WCAG 2.2 AA (axe: no violations;
  targets at least 24 × 24 px).
- **FR-041**: While an export is being prepared the Export button MUST show progress and not
  accept a second click; on success the dialog closes and a polite announcement names the file;
  on failure the dialog stays open with the message in an alert.
- **FR-042**: The exported SVG MUST have a `<title>` naming the model ("<base> — SchemaForge
  diagram") so it is labelled when embedded; nothing else is added for assistive technology.

**Observability**

- **FR-050**: Export makes no network request and logs nothing to a server. Failures are logged to
  the browser console like other editor errors.

### Key Entities

- **Export options**: format (SVG | PNG), area (whole | view), scale (1 | 2), background (white |
  transparent); remembered per browser.
- **Diagram scene**: the drawing to export: an area (x, y, width, height in canvas units) and,
  in order, table cards (box, header, rows with icon, name, type, badges) and relationship paths
  with their markers. Built from the model, its layout and the canvas geometry; independent of
  the output format.
- **Export file**: a name and its bytes (SVG text or PNG), handed to the browser as a download.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The 100-table / 1,000-column perf model exports as SVG and as PNG 1x of the whole
  diagram in under 3 s each (from Export to the download starting), p95 of 5 runs.
- **SC-002**: For every table in the fixtures used by the export tests, an export holds exactly the
  table names, column names, types and PK/FK badges shown on the canvas, and one relationship per
  drawable foreign key with the canvas's markers.
- **SC-003**: A PNG 1x of the current view differs from a screenshot of the same canvas area (with
  the editor's controls and background pattern hidden and nothing selected) by no more than 2% of pixels.
- **SC-004**: Exported SVGs contain no element or attribute outside an allow-list (svg, g, title,
  defs, marker, rect, path, circle, line, text, tspan, clipPath; geometry, style and font
  attributes), checked on every export test.
- **SC-005**: No CSP violation is reported during any export test, and `policy.json` is unchanged.
- **SC-006**: Every option of the dialog can be set and the export run with the keyboard alone;
  axe reports no violations in the open dialog.

## Assumptions

- The canvas geometry (256 px table width, row heights, paddings, badge sizes, marker shapes) is
  stable; the export reproduces it from the same constants rather than reading the page, so
  off-screen tables are exact too.
- The app's bundled font is loaded before a PNG export (the editor uses it already); an SVG viewer
  without it uses the fallbacks, which can make text slightly wider or narrower than on screen.
- Downloads use the same mechanism as Generate SQL's download (a file the browser saves); the File
  System Access picker is not used for images.
- Dark mode does not exist (feature 006), so exports always use the light tokens.

## Out of Scope

- PDF and any other format; server-side rendering; copying the image to the clipboard.
- Exporting a selection of tables, custom scales other than 1x and 2x, custom colors or themes.
- Embedding the model in the image (for re-import).
