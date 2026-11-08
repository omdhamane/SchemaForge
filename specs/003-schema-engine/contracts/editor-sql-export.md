# Contract: Editor "Generate SQL" (FR-001 – FR-007)

## Command

| Item | Value |
|---|---|
| Command ID | `sql.generate` (feature 001 command registry) |
| Label | Generate SQL |
| Header | button in the header toolbar, after "Save" |
| Palette | listed under "Export" |
| Shortcut | `Ctrl+Alt+G` (Windows/Linux), `Cmd+Alt+G` (macOS); `Ctrl/Cmd+Shift+G` is the browser's "find previous" |
| Enabled | always (also with errors: the engine's refusal is the feedback) |

The request body is the current in-memory model serialized exactly as "Save" writes it
(including unsaved changes, FR-002). The client is generated from the OpenAPI document
(`openapi-typescript` + `openapi-fetch`, FR-007); requests go to the relative path
`/api/v1/generate-sql` with a fresh `X-Request-ID` (UUID v4).

## Dialog states (data-model §10)

| State | Content | Focus on open |
|---|---|---|
| Requesting | title "Generate SQL", progress text "Generating SQL…" (`role="status"`), Cancel | Cancel |
| Preview | read-only monospace `<textarea>` with the script (labelled "Generated SQL"), warnings list (if any), buttons Copy, Download, Close | the text area |
| Refused | heading "SQL can't be generated: N errors", list of issues (code, message, element name) as buttons, Close | first issue |
| Unavailable | "SQL export is temporarily unavailable." plus "Your model is unchanged. Editing and saving still work.", buttons Try again, Close | Try again |

- Activating an issue closes the dialog, then selects and reveals the element (feature 001
  FR-071 behaviour).
- **Copy** writes the exact script with the Clipboard API and announces "SQL copied" in a live
  region; on failure it announces "Couldn't copy. Select the text and copy it manually."
- **Download** creates `Blob([sql], {type: "application/sql;charset=utf-8"})`; file name
  `<model file name without extension>.sql`, or `untitled.sql` for an unsaved model. The bytes
  equal the response's `sql` (no BOM, no newline conversion; FR-003).
- The dialog follows feature 001's dialog rules (focus trap, Escape closes, focus returns to the
  invoking control, WCAG 2.2 AA, design tokens only).

## Unavailable conditions (FR-005)

Network error, timeout after 8 s, status 413, 429, 5xx, 401, or a body that doesn't match the
contract → Unavailable. Status 422 `MODEL_INVALID` → Refused. Status 422 `DOCUMENT_REFUSED` →
Refused with the refusal message (shouldn't occur for editor models; covered by a unit test).

## Development and preview

- Vite `server.proxy` and `preview.proxy`: `/api` → `http://127.0.0.1:${SF_GATEWAY_PORT:-8081}`.
- With no gateway running, the proxy answers 502 and the editor shows Unavailable; the existing
  preview-based e2e job uses this to test US-3 without the stack.
- Full journeys (US-1, US-2) run in `e2e:container` against the Compose stack.

## Security policy (FR-006)

No change to `apps/web/security/policy.json`: `connect-src 'self'` covers same-origin `/api`. A
test asserts the policy source is unchanged by this feature.
