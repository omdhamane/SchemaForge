# Data model: Diagram export

Nothing is stored on a server and the model format is unchanged. Three in-memory shapes and one
browser setting.

## Export options (remembered per browser)

| Field | Type | Rule |
| --- | --- | --- |
| `format` | `"svg" \| "png"` | default `"svg"` (FR-003) |
| `area` | `"whole" \| "view"` | default `"whole"` |
| `scale` | `1 \| 2` | PNG only; default `1` |
| `background` | `"white" \| "transparent"` | PNG only; default `"white"`; SVG is always transparent |

Stored as JSON under `localStorage["sf.export.options.v1"]`. An unreadable or invalid value falls
back to the defaults field by field; storage errors (private mode, quota) are ignored.

## Scene (format-independent drawing)

| Field | Type | Rule |
| --- | --- | --- |
| `area` | `{ x, y, width, height }` (canvas units) | whole: bounds of cards and paths + 32 margin (FR-015); view: the viewport (FR-016) |
| `pixelSize` | `{ width, height }` | output size at scale 1: whole = area size; view = canvas client size |
| `title` | string | `"<base> — SchemaForge diagram"` (FR-042) |
| `clip` | boolean | true for the current view |
| `tables` | `SceneTable[]` | in model order; whole: all; view: those intersecting the area |
| `edges` | `SceneEdge[]` | in model order; drawn before tables, as on the canvas |

`SceneTable`: `x, y, width, height`, `header` (text, already truncated), `rows` (each: `y`,
`pk: boolean`, `name` (truncated), `nameBold: boolean`, `type` (truncated), `badges: ("PK" |
"FK")[]`), or `empty: true` for "No columns".

`SceneEdge`: `path` (SVG path data, identical to the canvas), `start: "many" | "one"`,
`end: "mandatory" | "optional"`, `dashed: boolean` (cardinality not derivable). A relationship
whose table is missing is not drawn, as on the canvas.

No scene field holds a model ID, a comment or any text that isn't drawn (FR-031).

## Export file

| Field | Type | Rule |
| --- | --- | --- |
| `name` | string | `<base>.svg` / `<base>.png` (FR-023) |
| `blob` | Blob | `image/svg+xml;charset=utf-8` or `image/png` |

`base`: local file name without `.schemaforge.json` / `.json`; else the server project's name;
else `untitled`. `/ \ : * ? " < > |` and C0 controls become `_`; leading and trailing dots and
spaces are trimmed; an empty result is `untitled`.

## PNG limits (FR-022)

`w = ceil(pixelSize.width × scale)`, `h = ceil(pixelSize.height × scale)`; refused when
`w > 16384 or h > 16384 or w × h > 100_000_000`.
