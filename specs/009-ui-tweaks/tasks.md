# Tasks: UI tweaks bundle

**Input**: Design documents from `specs/009-ui-tweaks/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ui.md, quickstart.md

**Tests**: included. Constitution V.1 asks for test-first domain rules, and V.5 asks for an e2e
test per user journey.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

- [X] T001 Record ADR-0015 (SF-V004 ignores letter case) in docs/adr/0015-sf-v004-ignores-letter-case.md and link it from the SF-V004 row of specs/001-visual-schema-editor/contracts/validation-rules.md ("changed by feature 009, ADR-0015")

## Phase 2: Foundational

None. The stories touch separate files, except US5's string sweep, which runs last (see
Dependencies).

## Phase 3: User Story 1 - No quoting warning for mixed-case names (P1) 🎯 MVP

**Goal**: SF-V004 ignores letter case and still flags reserved keywords and special characters, in the editor and the engine alike (FR-001 – FR-005).

**Independent Test**: semantic fixtures `v004-*` pass in `pnpm --filter web test` and in the engine's pytest; the golden SQL is unchanged.

- [X] T002 [P] [US1] Add fixture packages/contracts/fixtures/canonical-schema/v1/semantic/v004-mixed-case.json (tables "Customer" with columns "id", "firstName", "Café", "2fa"; table "Order") and v004-mixed-case.expected.json listing SF-V004 for "Order" (table), "Café" and "2fa" (columns) only
- [X] T003 [P] [US1] Update packages/contracts/fixtures/canonical-schema/v1/semantic/v004-needs-quoting.expected.json: drop the hit on table "Customer" (tbl_01JC8Q4Z6N7Y5V3K2M1H0G90A2) and keep the column "first name" hit
- [X] T004 [P] [US1] Add failing unit tests in apps/web/tests/unit/domain (validation rules test file) for "Customer"/"firstName" (no hit), "Order"/"USER" (reserved message), "unit price"/"2fa"/"Café" (message `needs quoting (use letters, digits, _)`)
- [X] T005 [P] [US1] Add the same failing cases to services/schema-engine/tests/unit/test_validation_rules.py, and update any existing expectation that relied on uppercase raising SF-V004
- [X] T006 [US1] Change SF-V004 in apps/web/src/domain/validation/rules/names.ts to use `^[A-Za-z_][A-Za-z0-9_$]*$` and the new message; update the header comment
- [X] T007 [US1] Add `PLAIN_NAME_ANY_CASE = re.compile(r"[A-Za-z_][A-Za-z0-9_$]*")` in services/schema-engine/src/schema_engine/validation/naming.py (leave `PLAIN_IDENTIFIER` and `needs_quoting` unchanged) and use it with `fullmatch` and the new message in services/schema-engine/src/schema_engine/validation/rules/names.py
- [X] T008 [US1] Update packages/contracts/naming/README.md (the SF-V004 sentence) to match ADR-0015
- [X] T009 [US1] Run the web contract test apps/web/tests/contract/semantic-fixtures.test.ts and the engine tests; confirm services/schema-engine/tests/contract/test_generate_sql.py golden SQL still quotes "Customer"

## Phase 4: User Story 2 - Tooltips for tables, columns and relationships (P2)

**Goal**: hover (500 ms) or focus (right away) shows key details; Esc, blur and pointer leave close the tooltip (FR-006 – FR-008, contracts/ui.md).

**Independent Test**: component test apps/web/tests/component/canvas/CanvasTooltip.test.tsx, plus the e2e tooltip scenario.

- [X] T010 [P] [US2] Write content builders `tableTooltip`, `columnTooltip`, `relationshipTooltip` (pure, returning lines per contracts/ui.md, using `formatDataType` and `relationshipSummary`) and the zustand `canvasTooltipStore` (`open(kind,id,anchor,via)`, `close()`, hover timer 500 ms, leave grace 150 ms, `suppress` during drag) in apps/web/src/app/canvasTooltip.ts
- [X] T011 [P] [US2] Unit tests for the content builders and store timers in apps/web/tests/unit/app/canvasTooltip.test.ts
- [X] T012 [US2] Create apps/web/src/components/canvas/CanvasTooltip.tsx: `#canvas-tooltip`, `role="tooltip"`, `data-tooltip-kind`, fixed position next to the anchor rectangle and kept inside the viewport, `onPointerEnter`/`onPointerLeave` keep it open, a capture-phase Esc listener that closes it and stops the event; design tokens only
- [X] T013 [US2] Add the hover triggers (table header and column rows) and focus triggers (node, column rows) in apps/web/src/components/canvas/TableNode.tsx; set `aria-describedby="canvas-tooltip"` while that element's tooltip is open
- [X] T014 [US2] Add the hover and focus triggers on the edge group in apps/web/src/components/canvas/RelationshipEdge.tsx (`tabIndex={-1}`, remove the `<title>`), with `aria-describedby` while open
- [X] T015 [US2] Render `<CanvasTooltip />` once in apps/web/src/components/canvas/SchemaCanvas.tsx and close or suppress it on node drag start/stop and on pane pointerdown
- [X] T016 [US2] Component test apps/web/tests/component/canvas/CanvasTooltip.test.tsx: focus opens it, hover opens it after 500 ms (fake timers), Esc closes it and keeps the selection, blur closes it

## Phase 5: User Story 3 - Collapsible side panels (P2)

**Goal**: toggle buttons collapse and expand the left and right panels; the state is kept across reloads (FR-010).

**Independent Test**: apps/web/tests/component/shell/PanelToggle.test.tsx, plus the e2e panels scenario.

- [X] T017 [P] [US3] Add `panels: { modelingTools?: "expanded" | "collapsed"; properties?: "expanded" | "collapsed" }` to `Preferences`, with parsing defaults of "expanded", in apps/web/src/app/dashboard/preferences.ts
- [X] T018 [US3] Create apps/web/src/app/panels.ts: a `panelsStore` (`load(userId)`, `setCollapsed(id, collapsed)` that persists through `updatePreferences`) and `openPanelOf(element)`, which expands the collapsed `[data-panel-id]` that contains the element
- [X] T019 [US3] Call `openPanelOf` before `openSectionOf` in `focusLater` in apps/web/src/app/ui.tsx
- [X] T020 [P] [US3] Create apps/web/src/components/shell/PanelToggle.tsx: a button named "Collapse X" or "Expand X", with `aria-expanded`, `aria-controls` and chevron icons
- [X] T021 [US3] Apply collapse to apps/web/src/components/shell/ModelingTools.tsx: `data-panel-id="modelingTools"`, `data-collapsed`, `w-10` when collapsed, content wrapper with `id` and `hidden`
- [X] T022 [US3] Apply collapse to apps/web/src/components/properties/PropertiesPanel.tsx in the same way (`data-panel-id="properties"`), loading `panelsStore` for the user
- [X] T023 [P] [US3] Unit test for preference parsing and `openPanelOf` in apps/web/tests/unit/app/panels.test.ts; component test apps/web/tests/component/shell/PanelToggle.test.tsx (toggle hides the content, focus stays on the button, state persists)

## Phase 6: User Story 4 - Smaller minimap (P3)

**Goal**: the minimap is 120 × 90 px instead of 200 × 150 (FR-009).

- [X] T024 [US4] Set `style={{ width: 120, height: 90 }}` on `<MiniMap>` in apps/web/src/components/canvas/CanvasControls.tsx and note the reason in the comment

## Phase 7: User Story 5 - "Schema" instead of "Project" (P3)

**Goal**: all user-facing text says Schema or Schemas (FR-011); identifiers, routes, API paths, contracts and storage keys don't change.

- [X] T025 [US5] Replace user-facing "Project(s)"/"project(s)" with "Schema(s)"/"schema(s)" in string literals and JSX text under apps/web/src (components, app, pages, dialogs, document titles, aria-labels, messages); leave code identifiers, routes, API paths, `projectId` and comments as they are
- [X] T026 [US5] Update unit and component tests under apps/web/tests that assert on the old wording
- [X] T027 [US5] Update the e2e specs under apps/web/tests/e2e that assert on the old wording

## Phase 8: Polish & Cross-Cutting

- [X] T028 Add e2e apps/web/tests/e2e/ui-tweaks.spec.ts: no SF-V004 for "Customer", the tooltip opens on focus and closes on Esc, the panels collapse and stay collapsed after reload, the minimap measures 120 × 90, the dashboard shows "Schemas"; include an axe check
- [X] T029 Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter web test`, the engine pytest and the affected e2e specs; record the results in the PR. *Result: all pass locally; the `@stack` specs (T027) could not run, because local image builds fail (`apk` can't verify dl-cdn.alpinelinux.org's TLS certificate), so they rely on CI.*

## Dependencies & Execution Order

- T001 comes first (documentation). US1 (T002–T009), US2 (T010–T016), US3 (T017–T023) and US4 (T024) are independent of each other.
- US5 (T025–T027) runs after US2 and US3, because it sweeps strings in files they change.
- T028 and T029 run last.

### Parallel Opportunities

- US1: T002, T003, T004 and T005 together; then T006 and T007 together.
- US2: T010 and T011 together; T013 and T014 after T012.
- US3: T017 and T020 together.

## Implementation Strategy

MVP is US1, the shared rule change. Then US2 and US3, then US4 and US5. The polish e2e runs at
the end.
