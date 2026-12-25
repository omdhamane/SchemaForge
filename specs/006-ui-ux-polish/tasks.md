# Tasks: UI/UX polish

**Input**: Design documents from `specs/006-ui-ux-polish/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: required. Constitution V.1 (test-first logic), V.5 (an e2e per journey, axe on every
state) and V.6 (negative tests). Within each story, write the tests first and confirm they fail
before implementing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: the user story of [spec.md](spec.md) the task serves (US1 – US6)

## Path conventions

- `WEB` = `apps/web`
- `TOK` = `packages/design-tokens`
- `UIC` = [contracts/ui-commands.md](contracts/ui-commands.md), `LAY` = [contracts/layout.md](contracts/layout.md)

---

## Phase 1: Setup

- [X] T001 Confirm `.specify/feature.json` points to `specs/006-ui-ux-polish` and the branch is
  `006-ui-ux-polish`; record the reference files (`01-dashboard.svg`, `02-database-editor.svg`,
  `design-tokens.json`) and their location in `checklists/visual-review.md` (created here with
  the sections of quickstart §6, empty).
- [X] T002 [P] Take "before" screenshots at 1440 × 900 and 1024 × 768 of the dashboard (empty, with
  projects), editor (empty, two tables, a table selected), sandbox panel, sign-in and sign-up, and
  attach them to `checklists/visual-review.md` (baseline for SC-005).

---

## Phase 2: Foundational (blocks every story)

- [X] T003 (FR-002) Write tests in `TOK/tests/build.test.ts` and `TOK/tests/contrast.test.ts` for the
  new tokens of research R9. The groups are spacing (4 – 48), radii (input 8, card 12), elevation,
  card border, canvas, layout sizes (header 64, editor bar 48, rail 224, panel 288) and the type
  scale. Add contrast checks for every new text pair (≥ 4.5:1) and non-text pair (≥ 3:1).
- [X] T004 (FR-002) Add the tokens to `TOK/tokens.json`, regenerate `TOK/dist/tokens.css`, and expose
  them as Tailwind theme values in `WEB/src/index.css`. Passes T003.
- [X] T005 (FR-002, SC-005) Add a lint rule that fails on hard-coded colours in components: stylelint
  (`color-no-hex`, no `rgb()`/`hsl()` outside the tokens file) for `WEB/src/**/*.css`, and an ESLint
  rule (`no-restricted-syntax` on string literals and `style` objects matching hex/`rgb(`, and on
  Tailwind arbitrary colour classes `-[#…]`) for `WEB/src/**/*.tsx`. Fix the existing hits.
- [X] T006 [P] (FR-007, FR-008, FR-009) Write component tests
  `WEB/tests/component/common/EmptyState.test.tsx` and `Skeleton.test.tsx`. Cover the icon tile,
  heading level from a prop, up to two actions, one `role="status"` message, the skeleton blocks
  `aria-hidden`, and no animation class under `prefers-reduced-motion`.
- [X] T007 [P] (FR-007, FR-008) Implement `WEB/src/components/common/EmptyState.tsx`,
  `Skeleton.tsx` and `IconTile.tsx` with token classes only; illustrations as inline SVG components
  without `<style>`. Passes T006.
- [X] T008 [P] (FR-014; research R3) Write tests in `WEB/tests/unit/app/shortcuts.test.ts`. A command
  with `yieldToTextEntry: true` doesn't run while an input, textarea or contenteditable has focus.
  Every existing Mod shortcut still runs there (Mod+S while typing saves).
- [X] T009 (FR-014) Add `yieldToTextEntry` to `CommandDescriptor` in `WEB/src/app/commands.ts` and
  honour it in `WEB/src/app/shortcuts.ts`; add the new command IDs of UIC to `COMMAND_IDS`.
  Passes T008.
- [X] T010 [P] (FR-032, FR-034; data-model §2 – §3) Write tests
  `WEB/tests/unit/app/dashboard/userStorage.test.ts` for the per-user `localStorage` helper:
  - keys `schemaforge:v1:<kind>:<userId>`, never the email;
  - unreadable values fall back to defaults;
  - another user's values are never returned.
- [X] T011 (FR-032, FR-034) Implement `WEB/src/app/dashboard/userStorage.ts`. Passes T010.

**Checkpoint**: tokens, lint rule, shared states, the shortcut flag and storage helper are in place;
all existing tests still pass.

---

## Phase 3: User Story 1 — Undo and redo every model change (Priority: P1) 🎯 MVP

**Goal**: every model change can be undone and redone, in order, from the keyboard, a button and the
palette.

**Independent test**: a sequence of different changes undone to the exact starting model and
redone to the exact final model (spec US1).

### Tests for User Story 1

- [X] T012 [P] [US1] (FR-010 – FR-015, SC-001) Write unit tests `WEB/tests/unit/app/history.test.ts`
  against `createEditorStore`:
  - **Round trip:** each command type of `WEB/src/domain/commands` undoes and redoes exactly.
  - **History rules:** view-only commands, selection and focus create no entries. A transaction is
    one entry. The limit is 100 (oldest dropped). A new change clears redo.
  - **Saved state:** undo to the saved revision is clean, any other is dirty.
  - **Read-only:** undo and redo are refused.
  - **Clearing:** `load()` clears the history.
  - **Selection:** it is restored only when its target exists.
- [X] T013 [P] [US1] (FR-013) Write unit tests `WEB/tests/unit/app/history/labels.test.ts`: every
  command type has a label; labels name the object ("rename table customer").
- [X] T014 [P] [US1] (FR-011, FR-014) Write component tests
  `WEB/tests/component/shell/UndoRedo.test.tsx`:
  - the Undo and Redo buttons are disabled when there is nothing to do, and carry their names,
    tooltips and `aria-keyshortcuts`;
  - Mod+Z, Mod+Shift+Z and Ctrl+Y work, and are left to the field when focus is in an input;
  - the polite announcement says "Undid: <label>".
- [X] T015 [US1] (US1 AS1 – AS6, SC-006) Write the e2e `WEB/tests/e2e/ui-us1-undo.spec.ts`:
  - **Undo all:** add a table, a column, a rename, a PK, a relationship and a move, delete a column,
    then undo all; the file contents equal the start.
  - **Redo all:** redo all; the file contents equal the end.
  - **Text field:** Ctrl+Z inside the name field undoes the text only.
  - **Read-only:** an archived project refuses undo (`@stack`).
  - **Accessibility:** axe on the editor bar with both states.

### Implementation for User Story 1

- [X] T016 [US1] (FR-010, FR-012, FR-015) Add the history to `WEB/src/app/store.tsx` (data-model §1):
  - `past` and `future` with `transaction(label, fn)`, `undo()`, `redo()` and the limit of 100;
  - `load()` clears it, and read-only refuses undo and redo;
  - validation is re-run after each undo or redo.
  Passes T012.
- [X] T017 [P] [US1] (FR-013) Implement `WEB/src/app/history/labels.ts` (command type → phrase).
  Passes T013.
- [X] T018 [US1] (FR-012) Wrap the multi-dispatch actions in transactions: multi-table drag stop in
  `WEB/src/components/canvas/SchemaCanvas.tsx`, auto-layout in `WEB/src/app/registerViewCommands.ts`,
  paste and import paths.
- [X] T019 [US1] (FR-011, FR-013, FR-014) Register `model.undo` and `model.redo` in
  `WEB/src/app/registerHistoryCommands.ts` (shortcuts per UIC, `yieldToTextEntry`), add them to
  `registerAppCommands.ts`, add Undo and Redo buttons with the polite announcement to the editor
  header (moved to the editor bar in US2). Passes T014 and T015.
- [X] T020 [P] [US1] (SC-002) Add `WEB/tests/perf/undo.perf.spec.ts`: 20 changes on the
  100-table / 1,000-column fixture, then undo and redo each; p95 under 100 ms. Record the numbers in
  `checklists/visual-review.md` (Performance).

**Checkpoint**: US1 works on its own; existing editor e2e suites pass.

---

## Phase 4: User Story 2 — A consistent look and navigation everywhere (Priority: P1)

**Goal**: one header on every route, the editor bar with the breadcrumb and actions, the reference
look, help in one place.

**Independent test**: visit the dashboard, a project, the sandbox panel, sign-in and sign-up; the
same header, colours, cards and help location; back to Projects in one click (spec US2).

### Tests for User Story 2

- [X] T021 [P] [US2] (FR-001, FR-004, FR-005) Write component tests
  `WEB/tests/component/shell/AppHeader.test.tsx` (LAY §1):
  - **Mark:** the gold mark is decorative.
  - **Navigation:** "Projects" is marked `aria-current` on the dashboard.
  - **Help:** it is the first item on the right on every route variant (editor, dashboard, auth,
    not-found).
  - **Account:** the menu when signed in, Sign in and Sign up when signed out.
- [X] T022 [P] [US2] (FR-003) Write component tests `WEB/tests/component/shell/EditorBar.test.tsx`
  (LAY §2):
  - **Breadcrumb:** "Projects / <name>" for a server project (link plus `aria-current`), the file
    name for a local model.
  - **Status and actions:** the save status; for a server project, History and Run in sandbox; for
    a local model, no server actions.
  - **Leaving:** "Projects" asks about unsaved changes first.
- [X] T023 [US2] (US2 AS1 – AS5, SC-004, SC-006) Write the e2e `WEB/tests/e2e/ui-us2-shell.spec.ts`
  (`@stack`):
  - **Every page:** the header and help at the same place on the dashboard, in the editor, with the
    sandbox panel open, and on sign-in and sign-up.
  - **One click back:** the breadcrumb returns to Projects in one activation.
  - **Two clicks to tools:** the sandbox, Generate SQL and History are each at most 2 activations
    from the dashboard's "Continue" card.
  - **Accessibility:** axe on each page.

### Implementation for User Story 2

- [X] T024 [US2] (FR-001, FR-004, FR-005) Implement `WEB/src/components/shell/AppHeader.tsx` and use
  it on every route in `WEB/src/App.tsx`: the editor shell, the dashboard, `AuthPages` and
  `NotFoundPage`. Remove the per-page headers. Passes T021.
- [X] T025 [US2] (FR-003, FR-011) Implement `WEB/src/components/shell/EditorBar.tsx` and
  `Breadcrumb.tsx`, and move the File menu, save status, Undo/Redo, Validate, Generate SQL,
  History and Run in sandbox from `Header.tsx` into it. `Header.tsx` is removed or reduced to the
  AppHeader composition. Passes T022.
- [X] T026 [US2] (FR-002, FR-006) Restyle with token classes:
  - the shell, the canvas background (`canvas`) and the table cards in
    `WEB/src/components/canvas/TableNode.tsx`, with PK/FK badges per LAY §3;
  - the dialogs and panels (`ui/dialog.tsx`, `ui/alert-dialog.tsx`, `sandbox/SandboxPanel.tsx`,
    `revisions/RevisionPanel.tsx`) to the shared panel style of LAY §7.
- [X] T027 [US2] (FR-007, FR-008) Replace the plain-text states with `EmptyState` and `Skeleton`:
  the empty canvas (visible "Start your schema"), no sandbox runs, no revisions, "Opening the
  project…", "Loading SchemaForge…".
- [X] T028 [US2] (SC-008) Update the locators of existing e2e specs that pointed at moved header
  controls (`getByRole("banner").getByRole("button", …)` for Save, Generate SQL, History, Run in
  sandbox) to the editor bar, without changing what they assert. List each changed spec in the
  commit message. Passes T023 and the existing suites.

**Checkpoint**: US1 and US2 together match the reference shell; all suites pass.

### As built (Phases 1 – 4)

- **T005**: no new rule. The existing ESLint rule (colour literals and arbitrary Tailwind colours
  in `.tsx`) and stylelint (colour literals in CSS) already enforce it; they cover the new files.
- **T008**: the tests are in `WEB/tests/unit/app/yieldToTextEntry.test.ts`, not `shortcuts.test.ts`.
  `isEditable` also checks for an editable ancestor (`[contenteditable]`), because jsdom has no
  `isContentEditable` and nested editable regions need it too.
- **T009**: only the IDs used by Phases 1 – 4 were added (`model.undo`, `model.redo`,
  `nav.projects`); later phases add theirs.
- **T012 / T013**: the step list shared by both tests is `WEB/tests/support/historySteps.ts` (one
  change of each of the 22 model-changing command types).
- **T016**: undo and redo keep the current viewport (pan and zoom are view-only, FR-087), so only
  the model's schema and table positions go back. `transaction()` records nothing when the model
  didn't change.
- **T017**: commands carry no readable arguments, so labels find the changed object by comparing
  the models before and after. For a column reorder the label names the first column whose
  position changed.
- **T018**: only the multi-table drag needed a transaction. Auto-layout is already one dispatch
  (`autoLayoutApply`). The app has no paste, and import opens a file (`load()`), which clears the
  history.
- **T019**: the announcement is `WEB/src/app/history/announcer.ts` and
  `WEB/src/components/history/UndoRedo.tsx` (`HistoryAnnouncement`). It sits outside the header,
  because the header's first status is the save status. Ctrl+Y is registered as `Mod+Y` on
  Windows and Linux only. When the shortcut has nothing to do, the announcement says so (the
  buttons are disabled then).
- **T020**:
  - First run on 2026-11-19 (it timed out in CI). The in-page wait watched the node of the first
    rendered table, but the canvas renders only visible tables, so after the moves pan the view the
    first node can be another table.
  - The test now follows the moved table by ID.
  - Undo p95 35 – 39 ms, redo p95 36 – 39 ms on this laptop (`checklists/visual-review.md`).
- **T023**: tagged `@stack`, so it runs only in the container suite. US4's "Continue" card doesn't
  exist yet, so the two-activation path starts from the project's link on the dashboard.
- **T024 / T025**:
  - The app header and the editor bar form one `banner` landmark: `Header.tsx` is now
    `AppHeader` with `EditorBar` as its child.
  - The editor keeps its `h1` "SchemaForge". On the dashboard, auth and not-found pages the name
    is a link and the page has its own `h1`.
  - Open and Save stay in the editor bar next to the File menu.
  - Outside the editor, Help opens a short help dialog.
  - `nav.projects` lives in `WEB/src/app/registerNavigationCommands.ts`. A local model asks
    before discarding its changes; a server project relies on autosave, as the account menu did.
- **T026**:
  - The table cards use the `card` radius, `card` shadow and `card-border`, with PK and FK badges.
  - The canvas uses the `diagram` background (the React Flow background variable).
  - Every dialog, including the sandbox and revision panels, takes the shared panel style from
    `ui/dialog.tsx` and `ui/alert-dialog.tsx`: `card` radius, `popover` shadow, 24 px padding.
- **T027**: there is no "no revisions" state, because a server project always has revision 1. The
  sandbox runs list has an empty state and a skeleton while it loads.
- **T028**: one locator changed. Every control that moved is still inside the `banner` landmark, so
  the existing `getByRole("banner")…` locators still match. `a11y.spec.ts` ("keyboard focus is
  always visible") tabbed into the header and expected the File menu. The first control is now
  Keyboard shortcuts in the top bar, so the test checks that control's focus with the same
  assertion.

---

## Phase 5: User Story 3 — Faster editing on the canvas (Priority: P2)

**Goal**: rename in place, Enter adds the next column, searchable types.

**Independent test**: create a table with ten named, typed columns from the keyboard on the canvas
(spec US3).

### Tests for User Story 3

- [X] T029 [P] [US3] (FR-016, FR-017, FR-020) Write component tests
  `WEB/tests/component/canvas/InlineRename.test.tsx`:
  - **Start:** double-click and F2 start editing a table's and a column's name.
  - **Finish:** Enter and blur commit as one history entry; Escape restores the name and focus.
  - **Errors:** an invalid or duplicate name keeps the field open with the panel's message.
  - **Canvas:** pointer events in the field don't drag the table.
- [X] T030 [P] [US3] (FR-018) Write component tests
  `WEB/tests/component/properties/EnterAddsColumn.test.tsx`: Enter in a column name (canvas and
  panel) commits and adds a focused column after it in one history group; Escape on the new, empty
  column removes it without a history entry.
- [X] T031 [P] [US3] (FR-019) Write component tests
  `WEB/tests/component/properties/TypeCombobox.test.tsx`:
  - **Pattern:** WAI-ARIA 1.2 roles and states (`combobox`, `aria-expanded`, `aria-controls`,
    `aria-activedescendant`).
  - **Keys:** typing filters (substring, case-insensitive), Down/Up move, Enter chooses, Escape
    keeps the old value.
  - **History:** one entry per chosen type.
- [X] T032 [US3] (US3 AS1 – AS5, SC-003, SC-006) Write the e2e `WEB/tests/e2e/ui-us3-editing.spec.ts`:
  - **Speed:** create a table with 10 columns using only the keyboard; record the key count and time
    in `checklists/visual-review.md` (SC-003).
  - **Renames:** F2 renames a table in place.
  - **Accessibility:** axe with the inline field and the open combobox.

### Implementation for User Story 3

- [X] T033 [US3] (FR-016, FR-017) Implement in-place editing in
  `WEB/src/components/canvas/TableNode.tsx`: inputs with `nodrag nopan`, the existing rename
  commands and validation messages. Change `table.rename` (F2) to edit in place, and add F2 on a
  focused column, in `WEB/src/app/canvasKeyboard.ts` (UIC "Changed"). Passes T029.
- [X] T034 [US3] (FR-018) Implement Enter-adds-column in `TableNode.tsx` and
  `WEB/src/components/properties/ColumnEditor.tsx` with `transaction()`. Passes T030.
- [X] T035 [US3] (FR-019) Implement `WEB/src/components/properties/TypeCombobox.tsx` on
  `WEB/src/components/ui/command.tsx` and use it in `ColumnEditor.tsx`. Passes T031 and T032.
- [X] T036 [US3] Update `specs/001-visual-schema-editor/contracts/ui-commands.md` with F2's new
  behaviour and the Enter path, referring to UIC (I.4).

**Checkpoint**: US3 works on its own; existing column and keyboard e2e tests pass.

---

## Phase 6: User Story 4 — A dashboard that finds projects quickly (Priority: P2)

**Goal**: project cards, sort, hero search, recents, quick actions, empty and loading states.

**Independent test**: with eight projects, sort, search, open two, return, and see them under
"Recent" (spec US4).

### Tests for User Story 4

- [X] T037 [P] [US4] (FR-032 – FR-034) Write unit tests `WEB/tests/unit/app/dashboard/recent.test.ts`
  and `sort.test.ts`:
  - **Recents:** opening records a project and moves it first; at most 4 are shown, 20 stored;
    archived and missing projects are left out; another user's recents are never shown.
  - **Sorting:** by last edited, name (locale-aware, case-insensitive) and created, each ascending
    and descending; the choice is kept per user.
- [X] T038 [P] [US4] (FR-030, FR-031, FR-035) Write component tests
  `WEB/tests/component/dashboard/ProjectCard.test.tsx` and `QuickActions.test.tsx`:
  - **Cards:** the name link, "Edited <relative>" with the exact `dateTime` and `title`, the
    revision, and the "Actions for <name>" menu with rename, duplicate, archive and restore.
  - **Quick actions:** "Continue <name>" only when a recent project exists.
- [X] T039 [US4] (US4 AS1 – AS6, SC-007, SC-006) Write the e2e `WEB/tests/e2e/ui-us4-dashboard.spec.ts`
  (`@stack`):
  - **Sort and search:** with eight projects, sort by name and last edited; the search announces the
    match count.
  - **Recents:** open two projects, return, and find them first under "Recent".
  - **States:** the empty state with New project and Import file, and the loading skeleton.
  - **Accessibility:** axe on each state, Projects and Archived.

### Implementation for User Story 4

- [X] T040 [US4] (FR-032, FR-034) Implement `WEB/src/app/dashboard/recentProjects.ts` and
  `preferences.ts` on `userStorage.ts`. Record a recent project when a project route opens
  (`WEB/src/App.tsx`, `ProjectRoute`). Passes T037.
- [X] T041 [US4] (FR-030, FR-031, FR-036) Implement `WEB/src/components/dashboard/ProjectCard.tsx`
  and replace the table in `Dashboard.tsx` with the card grid for both Projects and Archived,
  keeping the actions menu and dialogs. Passes T038.
- [X] T042 [US4] (FR-033, FR-035) Add the hero heading and the wide search field (filtering cards,
  recent ones included, with the polite count), the sort control, the quick-action cards (Q4) and
  the "Recent" row to `Dashboard.tsx` (LAY §4).
- [X] T043 [US4] (FR-007, FR-008) Use `EmptyState` (no projects, nothing archived, no matches with
  Clear search) and `Skeleton` cards while loading. Passes T039.
- [X] T044 [US4] (SC-008) Update the locators of `WEB/tests/e2e/mvp2-us2-dashboard.spec.ts` and
  other dashboard specs from table rows to cards, keeping their assertions.

**Checkpoint**: US4 works on its own.

---

## Phase 7: User Story 5 — Clearer relationships and a cleaner properties panel (Priority: P2)

**Goal**: relationships from table and column menus with a summary sentence; a panel that starts
with a summary.

**Independent test**: create a foreign key from a column's menu in three steps, without dragging
(spec US5).

### Tests for User Story 5

- [X] T045 [P] [US5] (FR-021 – FR-024, VIII.4) Write component tests
  `WEB/tests/component/dialogs/CreateRelationshipDialog.test.tsx`:
  - **Prefill:** from a table menu, a column menu and a drag.
  - **Summary sentence:** "Each order belongs to one user; a user can have many orders". The
    nullable variant says "zero or one". It never claims "one to one" unless a unique constraint on
    the child columns enforces it.
  - **After creating:** the new relationship is selected and announced.
- [X] T046 [P] [US5] (FR-027, FR-028) Write component tests
  `WEB/tests/component/properties/PropertiesSummary.test.tsx`:
  - **Summary card:** for a table and for nothing selected.
  - **Sections:** disclosure buttons with `aria-expanded`; their state is kept per user.
- [X] T047 [US5] (US5 AS1 – AS4, SC-006) Write the e2e `WEB/tests/e2e/ui-us5-relationships.spec.ts`:
  - **Three steps:** a foreign key from a column's menu.
  - **Drag:** dragging between tables opens the prefilled dialog.
  - **Panel:** the summary updates.
  - **Accessibility:** axe on the dialog and the panel.

### Implementation for User Story 5

- [X] T048 [US5] (FR-021, FR-022, FR-023, FR-024) Extend `WEB/src/components/dialogs/CreateRelationshipDialog.tsx`
  and `WEB/src/app/ui.tsx` (`openRelationship` with an optional source column). Add the summary
  sentence in a polite region, and select and announce the result. Add
  `relationship.createFrom` to the table and column menus in `TableNode.tsx`. Passes T045.
- [X] T049 [US5] (FR-025, FR-026) Rebuild `WEB/src/components/shell/ModelingTools.tsx` as card-style
  buttons (Add Table, Add Column, Create Relation, Search Nodes, Auto Layout). Implement
  `WEB/src/components/dialogs/SearchNodesDialog.tsx` (listbox of matching tables and columns; Enter
  focuses the choice on the canvas) and the `nodes.search` command (Mod+Shift+F) in
  `WEB/src/app/registerCanvasActions.ts`.
- [X] T050 [US5] (FR-027, FR-028) Add `WEB/src/components/properties/SummaryCard.tsx` and make the
  sections of `PropertiesPanel.tsx` collapsible, with the state in `preferences.ts`. Passes T046
  and T047.

**Checkpoint**: US5 works on its own.

---

## Phase 8: User Story 6 — Every canvas action without dragging or hidden focus (Priority: P2)

**Goal**: WCAG 2.2 gaps A1 – A4 closed.

**Independent test**: move a table with clicks only; every target ≥ 24 × 24 px or excepted; a
focused table at each edge stays visible (spec US6).

### Tests for User Story 6

- [X] T051 [P] [US6] (FR-041) Write component tests `WEB/tests/component/dialogs/MoveTableDialog.test.tsx`:
  arrow buttons move one grid step, X/Y fields set a position, each move is one history entry,
  names "Move left" etc.
- [X] T052 [US6] (FR-040, FR-042, SC-006) Write the e2e `WEB/tests/e2e/ui-us6-a11y.spec.ts`:
  - **Moving (2.5.7):** move a table with single clicks.
  - **Target size (2.5.8):** measure every interactive element of every page; each is
    ≥ 24 × 24 px or listed as an exception with its reason in the test.
  - **Focus not obscured (2.4.11):** focus a table at each canvas edge; no overlay intersects it.
  - **Consistent help (3.2.6):** help is at the same place on every page.

### Implementation for User Story 6

- [X] T053 [US6] (FR-041) Implement `WEB/src/components/dialogs/MoveTableDialog.tsx` and the
  `table.moveDialog` command with the "Move…" table menu item, dispatching `table.move`. Passes T051.
- [X] T054 [US6] (FR-040) Give the React Flow attribution link a 24 × 24 px minimum target with a
  token class in `SchemaCanvas.tsx` (keep the attribution; research R12); check every other target
  from T052.
- [X] T055 [US6] (FR-042) Move the minimap to the bottom-right and the zoom controls to the
  bottom-left, and pan a focused table fully into view inside their inset (`SchemaCanvas.tsx`,
  `WEB/src/app/canvasController.ts`). Passes T052.

**Checkpoint**: all six stories work independently.

### As built (Phases 5 – 9)

- **T029 – T031**: the canvas tests double-click with `fireEvent.doubleClick`. A pointer
  double-click in jsdom trips d3-drag, which reads `event.view`, and jsdom leaves it null.
- **T033**:
  - F2 edits in place whenever the table's node is rendered; without a canvas it still falls back
    to the panel's name field.
  - Column rows are focusable by pointer (`tabIndex=-1`) for F2. Keyboard users reach columns
    through the Properties panel, because the canvas stays one Tab stop.
  - Leaving an in-place field with an invalid name keeps the old name. Enter with an invalid name
    keeps the field open with the message.
- **T034**:
  - The new column and the rename before it form one history entry (`amendLast` in the store).
  - The new column is inserted right after the edited one (`addColumn` gained an `after` option).
  - Besides Escape, leaving the new column untouched also removes it. This keeps the existing
    "Add column" button flows unchanged. When focus leaves to a pointer press, the removal waits
    until the click has happened, so the layout doesn't move under the pointer. "Add column"
    replaces an untouched new column. Moving focus within the same column keeps it.
  - Keyboard-only e2e steps that pressed Enter in a column name now press Escape after it
    (`us6-keyboard.spec.ts`, the changed path recorded in UIC).
- **T035**:
  - The combobox is a plain input and listbox, not cmdk (no popover or portal; it keeps its place
    in the panel's tab order).
  - The e2e helpers that used `selectOption` on the old `<select>` use `chooseType`
    (`tests/e2e/support/editing.ts`) in a11y, sql-us2, us1 – us5 and us6. The assertions are
    unchanged.
- **T037 / T040**:
  - Recents are recorded whenever a server project becomes the open document (route, New project,
    import): an effect in `App.tsx` rather than only in `ProjectRoute`.
  - `preferences.ts` also holds the properties sections (T050).
- **T041 – T043**:
  - The empty-state buttons are "Create your first project" and "Import a file". "New project" and
    "Import file" would duplicate the quick-action names and make `getByRole` ambiguous.
  - The search count says "<n> projects match" and "No projects match".
- **T044**: the same project can now appear under "Recent", in the grid and in "Continue". Links
  and the "Actions for …" buttons are therefore looked up in the tab panel, in mvp2-us2,
  mvp2-us3, mvp2-us4-us6, mvp2-menus-a11y and ui-us2-shell. `ProjectUi.test.tsx` checks cards
  and EmptyState headings instead of table rows and sentences. The assertions are unchanged.
  `ui-us2-shell.spec.ts` now starts its two-activation check from "Continue <name>".
- **T048**:
  - The column menu is in the Properties panel's column editor ("More actions for column …").
    The canvas's table menu ("…" on the card header; Shift+F10 on a focused table) has Rename,
    Add column, Add relationship…, Move… and Delete table.
  - The "relationship created" announcement uses the editor's polite history region.
- **T049**:
  - The Modeling Tools labels follow the reference ("Add Table", "Create Relation", "Auto Layout").
    `us5-canvas.spec.ts` now uses "Auto Layout" (it said "Auto-layout").
  - `nodes.search` is a cmdk dialog like the palette.
  - The new commands live in `WEB/src/app/registerCanvasActions.ts`.
- **T050**:
  - The sections are Columns, Keys (primary key and unique constraints), Indexes and
    Relationships.
  - A command that focuses a field in a closed section opens it first (`focusLater` →
    `openSectionOf`).
- **T053**: the Move dialog's step is the 16 px canvas grid, not 24 px (layout.md §9). The model
  snaps positions to 16 px, so a 24 px step would land between grid lines.
- **T054**: the attribution link gets `min-h-6 min-w-6`. The 2.5.8 e2e found no other visible
  target under 24 × 24 px in the editor or on sign-in.
- **T055**:
  - The zoom controls and the minimap were already bottom-left and bottom-right. The fix is
    `ensureVisible`: it pans as little as needed to keep a focused table inside the canvas and
    clear of any overlay it actually overlaps (zoom controls, minimap, attribution).
  - The e2e includes a table that is fully on screen but under the zoom controls; the old check
    missed that case.
  - A table clicked with the pointer doesn't pan the view (the user is looking at it). Keyboard
    focus and new tables do.
- **FR-024 and Delete**: selecting a new relationship meets an existing rule: Delete prefers a
  selected relationship over the focused table (a unit test pins it). `a11y.spec.ts`'s dialog
  cases therefore click the `orders` table before pressing Delete. The assertions are unchanged.
- **T056**: "after" screenshots taken against the rebuilt Compose stack. "Recent" doesn't show in
  them, because capture.mjs imports its projects through the API without opening them.
- **T057**: recorded from the automated checks (ui-us6-a11y, ui-us3-editing, AppHeader tests) and
  code review (reduced motion). No manual screen-reader pass was done.
- **T058**: CSP sources unchanged (`security/`, `vite.config.ts`, `infra/` not modified). The
  built `dist/` has no `<style>` element and no new style injection. `policy.test.ts` and
  `csp.spec.ts` ran unchanged in `pnpm --filter web test` / `pnpm --filter web e2e`.
- **T060**: not done. The request limited verification to `pnpm format:check`, `pnpm lint`,
  `pnpm typecheck`, `pnpm --filter web test` and `pnpm --filter web e2e`, so `tools\verify.cmd
  full` and the stack suites (`@stack`, `@services`, perf) were left to CI.
  `checklists/quickstart-run.md` records what ran.
- **Empty states** (layout.md §5): the empty canvas has "Add table" and "Open a file". The
  sandbox's "No sandbox runs" has no "Run in sandbox" action (the run history doesn't know the
  controller); there is still no "no revisions" state (see T027).

---

## Phase 9: Polish and cross-cutting concerns

- [X] T056 (SC-005) Take the "after" screenshots (same states and sizes as T002), compare them with
  the reference and the baseline in `checklists/visual-review.md`, and note each difference with its
  reason (for example the 64/48 px proportions of clarification Q3).
- [X] T057 (SC-006) Do the manual WCAG 2.2 checks of quickstart §6.2 and §6.4 (2.4.11, 2.5.7,
  2.5.8, 3.2.6, reduced motion, keyboard-only pass of every new control) and record them in
  `checklists/visual-review.md`.
- [X] T058 (FR-051) Confirm the CSP is unchanged: `WEB/tests/unit/security/policy.test.ts` and
  `WEB/tests/e2e/csp.spec.ts` pass with no edits, and no new `<style>` element or origin appears
  (check the built `dist/` for inline styles).
- [X] T059 [P] (VII.4) Update `apps/web/README.md` (if present) or the root `README.md` editor
  section: undo/redo, in-place editing, Enter-adds-column, Search Nodes, Move…, and the dashboard's
  recents and sort, with their shortcuts.
- [ ] T060 (SC-008, V.8) Run [quickstart.md](quickstart.md) §2 – §7, including — **Deferred 2026-12-25** (owner decision: v0.7.1 accepted as is; not run)
  `tools\verify.cmd full`, and record every result, failures included, in
  `checklists/quickstart-run.md`.

---

## Dependencies and execution order

### Phase dependencies

- **Setup** (T001 – T002) first.
- **Foundational** (T003 – T011) blocks every story: tokens before restyling; the shortcut flag
  before undo; storage before recents and preferences.
- **US1** (T012 – T020) depends on Foundational.
- **US2** (T021 – T028) depends on Foundational; T025 moves US1's Undo/Redo buttons, so it comes
  after T019 or adds the buttons itself if US1 isn't done.
- **US3** (T029 – T036) depends on US1 (one history entry per edit) and Foundational.
- **US4** (T037 – T044) depends on Foundational (storage, states) and US2's header.
- **US5** (T045 – T050) depends on US1 (history) and US2 (rail styling).
- **US6** (T051 – T055) depends on US1 (one entry per move) and US2 (canvas layout).
- **Polish** (T056 – T060) depends on all stories.

### Within each story

Tests first and failing, then the logic (store, helpers), then the components, then the e2e passes.

### Parallel opportunities

- Foundational: T006/T007, T008, T010 in parallel after T003 – T005.
- US1: T012, T013, T014 together; T017 and T020 alongside T016.
- After US1 and US2: US3, US4, US5 and US6 can run in parallel (different files), except that US5
  (T048, T049) and US3 (T033) both touch `TableNode.tsx`: do them one after the other.

## Parallel example: User Story 1

```text
# Tests, all at once:
T012 history.test.ts   T013 labels.test.ts   T014 UndoRedo.test.tsx
# Then:
T016 store history   T017 labels.ts (parallel)   T020 undo perf (parallel)
```

## Implementation strategy

### MVP first

Setup, Foundational, then US1 (undo/redo) and US2 (shell and look), both P1. Together they are the
smallest valuable release: the reference look everywhere and the most-missed editing basic.
Validate with quickstart §2 – §4.

### Incremental delivery

1. US3 (faster editing), the biggest time saver.
2. US4 (dashboard).
3. US5 (relationships and panel).
4. US6 (accessibility gaps), before the release is called WCAG 2.2 AA.
5. Polish: visual review, manual WCAG checks, CSP confirmation, docs, full verification.

## Notes

- Every task cites the requirement IDs it serves (I.2).
- F2's changed behaviour is the only change to an existing keyboard path; it is recorded in research
  R4, UIC and, by T036, the 001 contract (I.4).
- Locator-only updates of existing e2e tests (T028, T044) must not change what the tests assert
  (SC-008).
