# Tasks: Diagram export (SVG and PNG)

**Input**: Design documents from `specs/008-diagram-export/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/export-ui.md,
quickstart.md

**Tests**: required (Constitution V.1, V.5, V.6). Domain tests are written first and fail before
the code.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on unfinished tasks)
- **[Story]**: US1 – US4 from spec.md

---

## Phase 1: Setup

- [X] T001 Create `apps/web/src/domain/export/`, `apps/web/src/app/export/`,
  `apps/web/tests/unit/export/`, `apps/web/tests/component/export/` with module headers naming
  feature 008.
- [X] T002 Read the canvas geometry from the running editor (table card width, header height,
  row height and padding, border, badge box, key icon box, handle connection offsets) and record
  the values with their CSS sources in `apps/web/src/domain/export/geometry.ts` (research R3).

---

## Phase 2: Foundational (blocks every story)

- [X] T003 [P] Unit tests first for `apps/web/src/domain/export/geometry.ts` in
  `apps/web/tests/unit/export/geometry.test.ts`: card height for 0, 1 and n columns; handle
  points; `edgePath()` equal to the current `RelationshipEdge` output for a plain, a parallel
  (index 0 / 1 of 2) and a self-referencing relationship.
- [X] T004 Implement `geometry.ts` (constants, `tableSize`, `handlePoints`, `edgePath`) and make
  `apps/web/src/components/canvas/RelationshipEdge.tsx` use `edgePath()` (no visual change;
  existing canvas tests stay green).
- [X] T005 [P] Unit tests first for `apps/web/src/domain/export/scene.ts` in
  `apps/web/tests/unit/export/scene.test.ts` with a fake measurer: tables, rows, PK icon, bold PK
  names, PK/FK badges, "No columns", truncation with "…" by code point (no split surrogate pair),
  edges with start/end markers and dashed broken relationships, a relationship to a missing table
  left out, whole-diagram bounds + 32 margin (FR-015), view area and dropping of tables and edges
  outside it (FR-016), no model ID anywhere in the scene (FR-031).
- [X] T006 Implement `scene.ts` (`buildScene(model, options, { measure, viewport, canvasSize,
  title, colors })`) using `geometry.ts`, the canvas's tables layout (positions, placement for
  tables without one) and `deriveCardinality`.
- [X] T007 [P] Unit tests first for `apps/web/src/domain/export/fileName.ts` in
  `apps/web/tests/unit/export/fileName.test.ts`: local names, project names, forbidden
  characters, trimming, empty → `untitled` (FR-023).
- [X] T008 [P] Implement `fileName.ts` (`imageFileName(source, ext)`).
- [X] T009 [P] `apps/web/src/app/export/measure.ts`: cached Canvas 2D measurer for the canvas
  fonts; awaits `document.fonts.load` for them (research R4).
- [X] T010 [P] `apps/web/src/app/export/download.ts`: Blob → `<a download>` click, object URL
  revoked afterwards (research R6).
- [X] T011 [P] `apps/web/src/app/export/options.ts` with tests in
  `apps/web/tests/unit/export/options.test.ts`: defaults, field-by-field fallback, storage errors
  ignored (FR-003; data-model "Export options").

**Checkpoint**: a scene can be built for any model and area.

---

## Phase 3: User Story 1 - Export the whole diagram as SVG (P1) 🎯 MVP

**Goal**: "Export image…" downloads `<base>.svg` with every table and relationship.

**Independent Test**: export a model with off-screen tables as SVG and compare it with the canvas.

- [X] T012 [P] [US1] Unit tests first for `apps/web/src/domain/export/svg.ts` in
  `apps/web/tests/unit/export/svg.test.ts`: well-formed (DOMParser, no parsererror),
  `viewBox`/`width`/`height`, `<title>`, markers, only allow-listed elements and attributes
  (SC-004), hostile names (`</text><script>`, `&`, quotes, `]]>`, U+0000, astral characters)
  escaped and harmless (FR-032), no ID, comment, `style`, `foreignObject`, `image`, `use`,
  external `url()` (FR-031).
- [X] T013 [US1] Implement `svg.ts` (`writeSvg(scene)`).
- [X] T014 [US1] `apps/web/src/app/export/store.ts`: dialog open/close, options, run (scene →
  file → download), progress, announcement, error (FR-041); reads the document source (file name
  or project name) for the base name.
- [X] T015 [US1] `apps/web/src/components/dialogs/ExportImageDialog.tsx` per contracts §2 (format
  and area radio groups, size and file-name line, Export / Cancel, empty-model state FR-004), and
  mount it in `apps/web/src/App.tsx` with the export store.
- [X] T016 [US1] `apps/web/src/app/registerExportCommands.ts`: `export.image`, Mod+Alt+E; add it to
  the File menu after Generate SQL and to the shortcuts help (FR-001); register in
  `registerAppCommands.ts`.
- [X] T017 [P] [US1] Component tests in `apps/web/tests/component/export/ExportImageDialog.test.tsx`:
  default options, empty model, Export calls the store, focus return, announcement.
- [X] T018 [US1] E2E `apps/web/tests/e2e/ui-export.spec.ts` (US1 AS1 – AS4): open a fixture with
  off-screen tables, export SVG, parse the download: every table name, column name, type and badge
  as in the model; edge count and markers; the `d` of each visible edge equals the canvas DOM's;
  visible tables' boxes equal the canvas DOM boxes (geometry check, T002); no selection after a
  selected table; empty model shows no Export; CSP violation listener reports nothing (SC-005);
  no network request is made during the export (FR-050).

**Checkpoint**: MVP: SVG of the whole diagram.

---

## Phase 4: User Story 2 - PNG at 1x / 2x, white or transparent (P1)

**Goal**: PNG downloads with the chosen scale and background.

**Independent Test**: export PNG 1x and 2x with both backgrounds; check sizes and pixels.

- [X] T019 [P] [US2] Unit tests first for `apps/web/src/domain/export/pngLimits.ts` in
  `apps/web/tests/unit/export/pngLimits.test.ts`: sizes rounded up, 16,384 per side, 100 M pixels
  (FR-022).
- [X] T020 [US2] Implement `pngLimits.ts`.
- [X] T021 [US2] `apps/web/src/app/export/png.ts`: draw the scene with Canvas 2D (`Path2D` for
  edges and markers, the same texts and colors), white or transparent background, `toBlob`
  (FR-021).
- [X] T022 [US2] Dialog: scale and background groups shown for PNG only; output size line; the
  over-limit alert and disabled Export (contracts §2); store routes PNG through `png.ts`.
- [X] T023 [US2] E2E `apps/web/tests/e2e/ui-export-png.spec.ts` (US2 AS1 – AS4): PNG 1x size =
  area; 2x = twice; corner pixel opaque white vs alpha 0; a card pixel opaque; an oversized model
  (tables placed 20,000 px apart) refused at 2x with the alert and nothing downloaded.

---

## Phase 5: User Story 3 - Export the current view (P2)

**Goal**: the visible canvas area, without editor controls.

**Independent Test**: zoom and pan, export the view as PNG 1x and compare with a screenshot of the
canvas.

- [X] T024 [US3] Store: current-view area from the React Flow viewport and the canvas's client
  size (research R7), passed to `buildScene`; the "no table in view" note.
- [X] T025 [US3] E2E in `apps/web/tests/e2e/ui-export-png.spec.ts` (US3 AS1 – AS3): zoomed view,
  PNG 1x size = canvas size; pixel difference against a canvas screenshot with the controls,
  minimap, attribution and background pattern hidden and nothing selected ≤ 2% (SC-003); SVG of the view holds only
  the visible tables; an empty view exports with the note.

---

## Phase 6: User Story 4 - Keyboard, palette and naming (P2)

**Goal**: keyboard-only use; files named after the model or project.

**Independent Test**: keyboard only through the palette; check the three naming cases.

- [X] T026 [US4] E2E in `apps/web/tests/e2e/ui-export.spec.ts` (US4 AS1 – AS4): Ctrl+Alt+E and
  the palette open the dialog with focus on the first option; every option set with Tab and the
  arrow keys; Escape closes and focus returns; `shop.schemaforge.json` → `shop.svg`; unsaved →
  `untitled.png`; announcement text; axe in each dialog state (SC-006).
- [X] T027 [P] [US4] Component test: a server project's name becomes the file name (`Online Shop.png`,
  `a/b:c` → `a_b_c.svg`), and the remembered options are restored when the dialog reopens.

---

## Phase 7: Polish & cross-cutting

- [X] T028 [P] Perf `apps/web/tests/perf/export.perf.spec.ts`: 100-table model, SVG and PNG 1x of
  the whole diagram, p95 of 5 < 3 s, via `support/report.ts` (SC-001).
- [X] T029 [P] `apps/web/tests/unit/security/policy-unchanged.test.ts` still passes, and the CSP
  e2e listener covers the export specs (FR-030, SC-005).
- [X] T030 Docs: README feature list and the keyboard-shortcuts table; the spec's FR traceability
  in `specs/008-diagram-export/checklists/requirements.md` notes.
- [X] T031 Run the checks named for this change (format, lint, typecheck, web unit/component
  tests, the export e2e specs) and record what ran in the "As built" notes in this file.

---

## As built (2026-12-02)

- **T002 geometry** (measured in Chromium): card 256 px wide; 1 px border; header 36 px; rows
  24 px with a 1 px divider between them (the first row's box is 25 px); "No columns" 32 px; edges
  start and end 6 px outside the card at mid-height. The canvas also shows NN and ID badges next to
  PK/FK, so the export draws them too ("match what is on screen"). Column types use the system
  monospace stack, not Geist Mono. `RelationshipEdge` now calls `edgePath()`, so the canvas and
  the export share one formula.
- **Validation badge**: a table with an issue shows a badge under its header on screen, which makes
  the card taller; the export leaves it out (FR-014), so for such a table the exported card and its
  edges sit a few pixels higher than on screen.
- **SVG**: no `clipPath` is needed: the `viewBox` crops the current view. The PNG is drawn with
  Canvas 2D (`Path2D` for edges, markers turned to the path's end tangents); no SVG image is loaded.
- **Focus**: the dialog returns focus to the control focused when it opened (captured in
  `openDialog`), like Generate SQL; Radix's default didn't when the first option took focus.
- **Tests**: unit (`tests/unit/export`, 25), component (`tests/component/export`, 8), e2e
  `ui-export.spec.ts` and `ui-export-png.spec.ts` (9 tests, chromium and firefox). SC-003 measured
  within 2% (pixels differing by more than 48 per channel, canvas overlays hidden through CSSOM).
- **T028 perf** (local, Chromium): SVG p95 187 ms, PNG 1x p95 1,267 ms for the 100-table model.
- **T031**: ran `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter web test` and
  the two export e2e specs; `toolserify.cmd full` was not run.

---

## Dependencies and execution order

- Phase 1 → Phase 2 → US1 (MVP) → US2 → US3 → US4 → Polish.
- US2 needs the store and dialog from US1. US3 needs the store, and US4 needs the dialog.
- Within a phase, [P] tasks touch different files.

## Parallel examples

- Phase 2: T003, T005, T007, T009, T010, T011 together.
- US1: T012 and T017 alongside T013 – T016.

## Implementation strategy

MVP = Phases 1 – 3 (SVG of the whole diagram), then PNG, then the current view and the keyboard
and naming journeys. Each story ends with its e2e green.
