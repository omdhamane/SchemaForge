# Implementation Plan: Diagram export (SVG and PNG)

**Branch**: `008-diagram-export` | **Date**: 2026-12-02 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/008-diagram-export/spec.md`

## Summary

Add "Export image…" to the editor: one dialog (format, area, scale, background) that downloads the
diagram as SVG or PNG, entirely in the browser.

The export does not screenshot the page. A pure **scene builder** turns the model, its layout and
the canvas's geometry constants into a format-independent drawing (cards, rows, texts, paths,
markers), cut to the chosen area. Two small renderers draw that scene:

- **SVG**: a string built from an element allow-list, with every text escaped;
- **PNG**: Canvas 2D drawing with the app's bundled font, then `canvas.toBlob`.

Neither needs a new CSP source: no `foreignObject`, no `blob:` or external image, no inline style
or script. Off-screen tables are exact, because nothing is read from the DOM except the current
viewport and the canvas size. The same geometry module is used by the canvas's relationship paths
and the export, so they cannot drift.

## Technical Context

**Language/Version**: TypeScript 5 strict, React 19 (editor only).

**Primary Dependencies**: existing `@xyflow/react` (its pure `getBezierPath` for edge paths), the
bundled Geist font, the existing command registry, dialogs and design tokens. **No new
dependency** (research R1).

**Storage**: the last export options in `localStorage` (`sf.export.options.v1`), like the other
editor settings. Nothing on a server.

**Testing**:

- Vitest unit tests, test-first, for the scene builder (geometry, truncation, area, bounds), the
  SVG writer (allow-list, escaping, `<title>`, no hidden text), the PNG size limits, file naming
  and the options store.
- Vitest component tests for the dialog (options shown per format, keyboard, empty model,
  progress, refusal).
- Playwright e2e (`ui-export*.spec.ts`, chromium and firefox): every user story, CSP violation
  listener, axe in the open dialog, keyboard-only run, downloads checked (name, SVG content
  against the canvas DOM, PNG dimensions and background pixels).
- Perf: `tests/perf/export.perf.spec.ts` with the 100-table model (report-only CI perf job).

**Target Platform**: current Chromium and Firefox, under the production CSP (the e2e preview
serves the built app with the policy).

**Project Type**: web application (monorepo); this feature touches `apps/web` only.

**Performance Goals**: 100 tables / 1,000 columns: SVG and PNG 1x of the whole diagram in < 3 s
each (SC-001). Budget: scene ≤ 300 ms (text measurement is cached per font and string), SVG string
≤ 200 ms, PNG drawing + encoding ≤ 2 s.

**Constraints**: CSP unchanged (FR-030); no network request (FR-050); PNG ≤ 16,384 px per side
and ≤ 100 M pixels (FR-022).

**Scale/Scope**: one dialog, one command, three domain modules, two renderers.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Article | Check | Status |
| --- | --- | --- |
| I.1 – I.4 Spec-driven | spec, clarifications, plan, tasks, analyze before code; IDs on every task | Pass |
| II Boundaries | Editor only; no service, no API, no contract change | Pass |
| III Contracts | No API or event; the model format is unchanged | Pass (N/A) |
| IV.8 Security | Policy file unchanged; SVG built from an allow-list with escaped text (negative tests with hostile names); no network | Pass |
| V.1, V.5, V.6 Testing | Scene builder and writers test-first; e2e per user story; negative tests (markup in names, CSP listener, oversized PNG) | Pass |
| VI.5 Documentation | Public functions documented | Pass |
| VII Observability | No service; console errors only, like other editor errors | Pass (N/A) |
| VIII.1 – VIII.4 UX | Keyboard dialog, WCAG 2.2 AA, design tokens; cardinality drawn with the canvas's own derivation | Pass |
| IX Simplicity | No new dependency; one scene, two renderers | Pass |
| X.7 Compose | The web image serves the same build; no stack change | Pass |

No violations; Complexity Tracking is empty.

**Post-design re-check (after Phase 1)**: still Pass. Sharing the edge geometry with
`RelationshipEdge` keeps on-screen and exported paths identical (VIII.4).

## Project Structure

### Documentation (this feature)

```text
specs/008-diagram-export/
├── spec.md
├── plan.md               # this file
├── research.md           # R1 – R7
├── data-model.md         # export options, scene, export file
├── quickstart.md
├── contracts/
│   └── export-ui.md      # dialog, command, file names, SVG profile, PNG limits
├── checklists/requirements.md
└── tasks.md              # /speckit-tasks
```

### Source Code (repository root)

```text
apps/web/src/
├── domain/export/
│   ├── geometry.ts        # canvas constants (card, header, row, badge, markers) + edge path
│   ├── scene.ts           # model + layout + area → Scene (pure; text measurer injected)
│   ├── svg.ts             # Scene → SVG string (allow-list, escaping)
│   ├── pngLimits.ts       # size checks (FR-022)
│   └── fileName.ts        # <base>.svg / .png (FR-023)
├── app/export/
│   ├── measure.ts         # Canvas 2D text measurer with cache (app font)
│   ├── png.ts             # Scene → PNG Blob via Canvas 2D
│   ├── download.ts        # Blob → download (a[download], revoked object URL)
│   ├── options.ts         # remembered options (localStorage)
│   └── store.ts           # dialog state, export run, announcements
├── app/registerExportCommands.ts   # export.image (Mod+Alt+E)
├── components/dialogs/ExportImageDialog.tsx
└── components/canvas/RelationshipEdge.tsx   # uses geometry.edgePath (shared)

apps/web/tests/
├── unit/export/           # geometry, scene, svg, pngLimits, fileName, options
├── component/export/      # ExportImageDialog
├── e2e/ui-export.spec.ts           # US1 – US4
├── e2e/ui-export-png.spec.ts       # US2, US3 pixels
└── perf/export.perf.spec.ts        # SC-001
```

**Structure Decision**: domain modules are pure and run in Vitest without a DOM canvas; the
browser-only parts (measuring, drawing, downloading) sit in `app/export` behind small interfaces.

## Complexity Tracking

None.
