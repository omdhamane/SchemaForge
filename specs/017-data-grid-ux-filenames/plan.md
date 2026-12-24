# Implementation Plan: 017 Data grid UX + schema-named downloads

**Spec**: [spec.md](spec.md) · Web app only (`apps/web`); no service or contract changes.

## Technical approach

- **Download names** — `domain/export/fileName.ts`: `sanitizeSchemaName(raw)` (FR-009) and
  `schemaFileName(source, ext)`; `SchemaSource` = server project name | local file name. One
  app-level `currentSchemaSource()` (App.tsx) feeds every export:
  - schema file: `DEFAULT_FILE_NAME` → `schema.schemaforge.json`; server "Save to file" uses the helper.
  - SQL: `sqlExport` store takes `getSource()`; `sqlFileName(source)`.
  - SVG/PNG: existing `imageFileName` delegates to the helper (fallback becomes `schema`).
  - OpenAPI: `tryApi` deps gain `fileName(ext)`.
  - CSV: new `domain/data/csvExport.ts` (`rowsToCsv`), triggered from the grid's More menu.
- **Selection** — `app/data/store.ts`: `selected: ReadonlySet<rowId>`, `anchor`, `toggle`,
  `selectRange`, `selectAll`, `clearSelection`; cleared on open/close. The grid prunes ids that no
  longer exist.
- **Multi-delete** — existing `deleteRows(tableId, ids)` is already one command → one history entry.
  Confirmation via `uiStore.openConfirm` (existing alert dialog).
- **Undo/Redo** — buttons + dialog keydown call `editor.undo()/redo()`, enabled by
  `selectCanUndo/selectCanRedo`; stopPropagation so the global shortcut does not double-fire.
- **Toolbar** — lucide icons, Radix `dropdown-menu` for More, `Button` variants (primary for
  sandbox); token classes only (no inline styles → CSP unchanged). Zebra via `even:bg-muted/40`.

## Constitution check

Local-first, keyboard + WCAG 2.2 AA, strict CSP, tests with each change: satisfied (no new
network calls, no inline styles, ARIA checkboxes with names, confirm dialog is the existing
accessible alert dialog).

## Testing

Unit: sanitizer, file names per export, CSV serializer, selection store. E2E: `ui-data-grid`
(selection, confirm, undo), export specs updated for the new fallback.
