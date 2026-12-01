# Research: Diagram export (SVG and PNG)

## R1 – Build the image from the model, not from the DOM

- **Decision**: a pure scene builder draws from the model, its layout and the canvas's geometry
  constants. A library that serializes the DOM (html-to-image, dom-to-image, html2canvas) is not
  used.
- **Rationale**:
  - The canvas renders only tables in or near the viewport, so a DOM capture misses off-screen
    tables (FR-012).
  - DOM serializers copy computed styles into inline `style` attributes inside a `foreignObject`,
    then load the result as a `data:`/`blob:` image. That breaks FR-031 (hidden DOM, ARIA text,
    sr-only labels end up in the file), and `blob:` images would need a CSP change (FR-030).
  - Inline `style` attributes in an SVG we generate are fine for a downloaded file, but the
    renderer emits presentation attributes instead, so the same allow-list check covers both.
- **Alternatives**: html-to-image (CSP, hidden data, off-screen tables); rendering a second hidden
  React Flow instance of the whole diagram (slow for 100 tables, same capture problems).

## R2 – PNG through Canvas 2D, not through an SVG image

- **Decision**: the PNG renderer draws the scene directly with Canvas 2D (`fillRect`, `Path2D`,
  `fillText`), then `canvas.toBlob("image/png")`.
- **Rationale**: drawing the SVG into a canvas needs an `<img>` with a `blob:` or `data:` URL, and
  an SVG loaded as an image can't use the page's fonts (text would fall back). Canvas 2D uses the
  page's loaded Geist font, needs no image load and no CSP change. `Path2D` accepts the same path
  strings as the SVG, so both outputs share one geometry.
- **Alternatives**: SVG → `data:` image → canvas (allowed by `img-src data:`, but wrong font and
  slower for large scenes).

## R3 – Geometry: one module for the canvas and the export

- **Decision**: `domain/export/geometry.ts` holds the table card measurements (256 px wide,
  header, row, padding, badge, icon), the handle positions and `edgePath()` (self-loop, parallel
  offset, bezier through `@xyflow/system`'s pure `getBezierPath`). `RelationshipEdge` calls
  `edgePath()` instead of its own copy.
- **Rationale**: one source keeps exported paths byte-identical to the canvas (SC-002, VIII.4).
  The card constants are checked against the rendered DOM in e2e (a visible table's box, header
  and row heights), so a CSS change that moves the canvas fails a test instead of drifting.
- **Handles**: React Flow takes the connection point from the handle's box (right side:
  `x = handle.x + handle.width`, `y = handle.y + handle.height / 2`), and its default CSS centers
  the 12 px handle on the node border. The exact offsets are read once from the running canvas,
  pinned in `geometry.ts`, and checked in e2e against the rendered edge paths.

## R4 – Text measurement and truncation

- **Decision**: the scene builder takes a `measure(text, font)` function. In the browser it is a
  cached Canvas 2D `measureText` with the canvas's fonts (Geist 14 px semibold for headers, 12 px
  for names, Geist Mono 12 px for types); in unit tests a deterministic fake. Truncation follows
  CSS `text-overflow: ellipsis`: the longest prefix (by code points, not splitting surrogate
  pairs) that fits with "…".
- **Rationale**: the file then holds only visible text (FR-031) and matches the screen (FR-012).
  The PNG uses the same strings, so both formats agree.
- **Font loading**: before measuring, `document.fonts.load()` is awaited for the three fonts
  (already loaded by the editor; this only guards a cold start).

## R5 – SVG profile and escaping

- **Decision**: SVG 1.1, `xmlns` only, `viewBox` + `width`/`height`, a `<title>`, `<defs>` with
  the four markers and a `clipPath` for the current view, then cards and paths. Elements: svg, g,
  title, defs, marker, rect, path, circle, line, text, tspan, clipPath. Attributes: geometry,
  `fill`, `stroke`, `stroke-width`, `stroke-dasharray`, `font-family`, `font-size`,
  `font-weight`, `text-anchor`, `dominant-baseline`, `marker-start`/`marker-end`
  (`url(#id)` to local markers only), `clip-path` (local), `opacity`, `id` (markers and clip
  only), `rx`, `viewBox`, `refX`/`refY`, `markerWidth`/`markerHeight`, `markerUnits`, `orient`.
  Text content is escaped (`& < > " '`) and stripped of characters XML 1.0 forbids.
- **Rationale**: SC-004 allow-list test; FR-032 injection safety; no `id` derived from model IDs
  (FR-031).

## R6 – Downloads

- **Decision**: `URL.createObjectURL(blob)` on an `<a download>` clicked programmatically, revoked
  right after; the same approach as Generate SQL's fallback download.
- **Rationale**: object URLs used as a download link are navigations, not resource loads, so no
  CSP directive applies (verified in e2e with the CSP violation listener).

## R7 – Current view geometry

- **Decision**: the area is the canvas element's client size and the React Flow viewport
  `{ x, y, zoom }`: area in canvas units = `(-x / zoom, -y / zoom, width / zoom, height / zoom)`.
  The output keeps screen pixels: SVG `width/height` = canvas size, `viewBox` = area; PNG scales
  by `zoom × scale`. Tables and paths wholly outside are dropped (FR-016); partly visible ones are
  clipped.
