# Quickstart: Diagram export

Prerequisites: `pnpm install`; no stack needed (export is browser-only).

## Automated

```powershell
pnpm --filter web test
```

Unit and component tests: scene, SVG writer, PNG limits, names, options, dialog.

```powershell
pnpm --filter web exec playwright test tests/e2e/ui-export.spec.ts tests/e2e/ui-export-png.spec.ts
```

Builds and previews the app under the production CSP. Expected:

- every user story passes in chromium and firefox;
- no CSP violation is reported;
- axe reports nothing in the open dialog.

Perf (report-only):

```powershell
pnpm --filter web exec playwright test --config=playwright.perf.config.ts tests/perf/export.perf.spec.ts
```

Expected: SVG and PNG 1x of the 100-table model are each under 3 s (p95 of 5).

## By hand

1. `pnpm --filter web dev`, open the editor, then open a fixture with relationships
   (`packages/contracts/fixtures/canonical-schema/v1/valid/*.json`).
2. Press Ctrl+Alt+E and export SVG / Whole diagram. Open the file in a browser tab: every table is
   there, including off-screen ones; there is no selection or handles.
3. Switch to PNG, 2x, Transparent, and export. The image is twice the 1x size, and its background is
   transparent.
4. Zoom in, switch to Current view, and export PNG 1x. It matches the visible canvas without the
   controls.
