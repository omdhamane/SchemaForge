# Contract: Export image (editor UI and file profile)

## 1. Command

| Id | Title | Shortcut | Where |
| --- | --- | --- | --- |
| `export.image` | Export image… | Ctrl/Cmd+Alt+E | File menu (after Generate SQL), command palette, shortcuts help |

Enabled whenever the editor is shown; for an empty model the dialog explains instead (FR-004).

## 2. Dialog "Export image"

- `role="dialog"`, name "Export image", description "Download the diagram as a picture. Nothing
  leaves your browser."
- Radio groups (arrow keys move within a group, Tab between groups):
  1. **Format**: SVG (scalable), PNG (bitmap).
  2. **Area**: Whole diagram, Current view.
  3. **Scale** (PNG only): 1x, 2x.
  4. **Background** (PNG only): White, Transparent.
- A line under the options: the output size (`1,234 × 567 px` for PNG, `scalable` for SVG) and the
  file name.
- Buttons: **Export** (primary), **Cancel**. Export shows "Exporting…" and is `aria-disabled`
  while running.
- Empty model: the options are replaced by "There is nothing to export yet. Add a table first.",
  and only **Close** is offered.
- Current view with no table in it: a note "The current view holds no table."
- PNG over the limit (FR-022): an `role="alert"` message: "This PNG would be W × H px, more than
  browsers can draw (16,384 px per side, 100 million pixels). Choose 1x, Current view or SVG."
  Export is disabled until an option changes.
- On success: the dialog closes, focus returns to the trigger, and the polite region announces
  "Exported <file name> (<format>, <area>)."
- On failure: the dialog stays open with an alert "The image couldn't be exported." The error is
  logged to the console.

## 3. File names

See data-model.md, "Export file". Examples: `shop.schemaforge.json` → `shop.svg`; project
"Online Shop" → `Online Shop.png`; project `a/b:c` → `a_b_c.svg`; unsaved → `untitled.svg`.

## 4. SVG profile

```xml
<svg xmlns="http://www.w3.org/2000/svg" width="W" height="H" viewBox="X Y W' H'">
  <title>shop — SchemaForge diagram</title>
  <defs><!-- 4 markers; clipPath for the current view --></defs>
  <g><!-- edges: path with marker-start / marker-end --></g>
  <g><!-- tables: rect card, rect header, text name, rows: path icon, text, rect badge, text --></g>
</svg>
```

- Allowed elements and attributes: research R5. No `style`, `class`, `foreignObject`, `image`,
  `use`, `a`, `script`, event attributes, `xlink:*`, external `url()`, `data:` or comments.
- Fonts: `font-family="Geist Variable, Geist, ui-sans-serif, system-ui, sans-serif"`; types
  `Geist Mono Variable, Geist Mono, ui-monospace, monospace` (whichever the canvas uses).
- Colors: the design tokens' hex values, resolved when the scene is built.

## 5. PNG profile

- Size: `pixelSize × scale` (rounded up), refused past the limits.
- Background: opaque `#FFFFFF` or fully transparent.
- Drawn with Canvas 2D using the page's loaded fonts; `image/png`, no metadata chunks beyond what
  the browser writes.
