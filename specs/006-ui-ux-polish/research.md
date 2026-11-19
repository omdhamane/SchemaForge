# Research: UI/UX polish

**Feature**: [spec.md](spec.md) · **Plan**: [plan.md](plan.md) · **Date**: 2026-11-19

Each decision lists what was chosen, why, and what else was considered. Code references are to
`apps/web` unless stated.

## R1. Undo and redo: snapshots of the immutable model

- **Decision**: The editor store keeps a history of snapshots `{ model, revision, label }` around
  `dispatch()`. The model is immutable and frozen (`src/domain/commands/core.ts`), so a snapshot is
  a reference, not a copy; unchanged tables and columns are shared between snapshots. Undo restores
  the previous snapshot's model **and its revision number**; redo moves forward. A new committed
  change discards the redo branch. At most 100 entries (FR-012); the oldest is dropped.
- **Rationale**: Every model change already goes through `dispatch(command)`, so one place sees all
  of them (FR-010), including pasted, imported and auto-layout changes. No command needs an inverse,
  so the 20+ existing commands stay untouched. Restoring the revision number makes "undo back to the
  saved state" clean automatically, because dirty is `revision !== savedRevision` (FR-015). Memory:
  a 100-table / 1,000-column model is about 0.5 MB, but snapshots share structure, so 100 entries
  stay well under a few MB.
- **Alternatives considered**:
  - Inverse commands (command pattern with `undo()`): every command needs a correct inverse, a
    source of subtle bugs, and pasted or imported content has no natural inverse.
  - JSON patches (diffs): smaller, but needs a diff library and replay logic, for a size benefit the
    sharing already gives.
  - Persisting the history (clarification Q2: no).

## R2. Grouping and labels

- **Decision**: A history entry is created per committed `dispatch()` that changes the model and is
  not view-only. Several dispatches that form one user action are grouped with
  `editor.transaction(label, () => …)` (multi-table drags, auto-layout, Enter-adds-column's "apply
  name + add column"). Text fields already dispatch on commit (Enter, blur, selection), not per
  keystroke (clarification Q1), so no extra grouping is needed for them. The label comes from a map
  of command types to phrases ("table.rename" → "rename table <name>"), used for the polite
  announcement (FR-013).
- **Rationale**: Grouping at the store keeps commands unaware of history.
- **Alternatives considered**: time-based coalescing (merge changes within 500 ms): unpredictable
  for users and tests.

## R3. Keyboard routing of Ctrl+Z

- **Decision**: `model.undo` (Mod+Z) and `model.redo` (Mod+Shift+Z, and Ctrl+Y on Windows and Linux)
  are registered commands of scope `global`. Today the shortcut dispatcher (`src/app/shortcuts.ts`)
  skips only **non-modifier** shortcuts while focus is in an editable element; Mod shortcuts still
  fire there (so Ctrl+S saves while typing). Undo and redo therefore get a new per-command flag,
  `yieldToTextEntry: true`: when the event target is editable the dispatcher leaves the event to the
  browser, so the field's own text undo applies (FR-014). Every other command keeps today's rule.
  Undo and redo are also in the editor bar and the command palette (FR-011).
- **Rationale**: A one-line rule in the dispatcher, opt-in per command, changes nothing for the
  existing shortcuts.
- **Alternatives considered**: intercepting Ctrl+Z everywhere and forwarding to fields: fragile, and
  it breaks native undo in inputs; making all Mod shortcuts yield in text fields: changes Ctrl+S and
  others (FR-050).

## R4. In-place editing on the canvas

- **Decision**: Table and column names in `TableNode` become editable in place: double-click, or F2
  on the focused table or column, swaps the name for an input with the `nodrag` and `nopan` classes
  (React Flow ignores pointer events on them). Enter commits through the same commands and the same
  validation as the properties panel (FR-016, FR-017); Escape cancels; blur commits. **F2 changes
  where it edits**: today `table.rename` (F2) moves focus to the properties panel's name field; it
  now edits in place, and the panel's field stays available. This is a deliberate change of an
  existing behaviour, recorded here and in [contracts/ui-commands.md](contracts/ui-commands.md).
- **Rationale**: Editing on the canvas is the request (E2); reusing commands keeps validation
  identical.
- **Alternatives considered**: a floating rename popover: a second UI for the same field.

## R5. Enter adds the next column

- **Decision**: In a column name field (canvas or panel), Enter commits the name and dispatches
  `column.add` after that column in one history group, then focuses the new name field. Escape on a
  new, still-empty column removes it (undo-neutral, because the group is dropped). The default type
  is the one `column.add` uses today.
- **Rationale**: FR-018 – FR-020, without a new command.

## R6. Type picker with search

- **Decision**: The type field becomes a combobox (WAI-ARIA 1.2 combobox with listbox popup) built
  on the existing `cmdk` + Radix popover already in `src/components/ui/command.tsx`. Typing filters
  the `DATA_TYPES` list; arrows move; Enter chooses; Escape closes. It keeps a visible label and
  shows the current type.
- **Rationale**: No new dependency (IX.2); cmdk is already used by the command palette and works
  under `style-src 'self'` (it injects no `<style>` elements).
- **Alternatives considered**: a native `<datalist>`: inconsistent across browsers and not styleable
  with the tokens.

## R7. Relationships

- **Decision**: Keep the existing dialog (`CreateRelationshipDialog`) as the one place relationships
  are made. Add entry points: a table's and a column's menu ("Add relationship…", prefilled source;
  FR-021); the Modeling Tools button ("Create Relation"); dragging between tables already opens it
  with both tables (FR-022; unchanged). The dialog gains a plain-language summary computed from the
  chosen columns and the parent key ("Each order belongs to one user; a user can have many orders";
  "…zero or one…" when the child column is nullable), never stating a cardinality the constraints
  don't enforce (FR-023, VIII.4). The new relationship is selected, scrolled into view and announced
  (FR-024).
- **Rationale**: One dialog, more ways to reach it.

## R8. Layout: header, editor bar, rails, panels

- **Decision**: One `AppHeader` (64 px, navy, gold mark + name, primary navigation "Projects" when
  signed in, help, account) for every route, replacing the editor `Header` and the dashboard and
  auth headers (FR-001, FR-005). The editor adds an `EditorBar` (48 px, white, bottom border) with
  the breadcrumb, the save status and the actions: Undo, Redo, Validate, Generate SQL, History, Run
  in sandbox (FR-003). The File menu, Open and Save move to the editor bar's left as today's File
  menu. The Modeling Tools rail becomes card-style buttons with icons (Add Table, Add Column, Create
  Relation, Search Nodes, Auto Layout; FR-025). The properties panel narrows to the reference
  proportion (288 px) and starts with a summary card (FR-027).
- **Rationale**: The clarified proportions (Q3): 64 + 48 px = 112 px of chrome instead of the
  reference's 148 px.
- **Alternatives considered**: a left navigation sidebar for Projects / Editor: takes canvas width.

## R9. Design tokens

- **Decision**: Extend `packages/design-tokens/tokens.json` (the source; `dist/tokens.css` is
  generated and contrast-tested) with: a spacing scale (4, 8, 12, 16, 24, 32, 48 px), radii (input
  8, card 12), elevation (card shadow, popover shadow), the card border from the reference
  (`#E0E5EC`, decorative, so the 3:1 non-text rule doesn't apply to it), the canvas background
  (`#EEF2F6`), layout sizes (header 64, editor bar 48, tool rail 224, properties 288) and a type
  scale (12, 14, 16, 18, 24, 32 px). Components use only these (FR-002). A lint rule (stylelint for
  CSS, an ESLint rule for class strings and inline styles) fails on hex, `rgb()` and arbitrary
  Tailwind colour values outside the tokens.
- **Rationale**: Constitution VIII.3; SC-005 "0 colours outside the tokens" becomes a check, not a
  review.

## R10. Empty and loading states

- **Decision**: One `EmptyState` component (icon tile, heading, one sentence, up to two actions) and
  one `Skeleton` component (token-coloured blocks shaped like the content, `aria-hidden`, with a
  visually hidden `role="status"` "Loading projects…"). Animations use CSS classes only and stop
  under `prefers-reduced-motion` (FR-007, FR-008). The illustrations are inline SVG components
  (no external images, no `<style>` in the SVG).
- **Rationale**: CSP-safe (no inline `<style>`), consistent, accessible.

## R11. Dashboard: cards, sort, recents, preferences

- **Decision**: The project list API already returns `id`, `name`, `createdAt`, `updatedAt`,
  `latestRevision` (`packages/contracts/openapi/projects.v1.yaml`); cards and sorting are client-side
  (FR-030 – FR-032, FR-051). "Recent" and the preferences are stored in `localStorage` under keys
  that include the signed-in user's ID (never the email), versioned, and pruned to 20 entries
  (4 shown; FR-034). Opening a project (route `/projects/:id` resolved) records it. Missing or
  archived projects are left out by intersecting with the loaded list. The hero search (Q5) filters
  the same list; the quick-action cards follow Q4.
- **Rationale**: No backend change; per-user keys prevent showing one user's recents to another on a
  shared browser (edge case).
- **Alternatives considered**: storing recents on the server: a backend feature (out of scope).

## R12. Accessibility items A1 – A4

- **A1 (2.5.8)**: Keep the React Flow attribution (its MIT licence asks for it unless you have a Pro
  subscription), but give the link a 24 × 24 px minimum target with padding, through a token-based
  class. The 12 px connection handles stay (equivalent-control exception: the dialog).
- **A2 (2.5.7)**: A "Move…" item in the table menu opens a small dialog with four arrow buttons
  (grid step) and X/Y fields; it dispatches the existing `table.move` command, so it's one undo
  entry per move (FR-041).
- **A3 (3.2.6)**: Help is part of `AppHeader`, at the same place on every route (FR-005).
- **A4 (2.4.11)**: When a table receives focus, the canvas pans it fully into view, inset by the
  minimap's and the zoom controls' boxes; the minimap moves to the bottom-right corner and the zoom
  controls to the bottom-left, inside the inset (FR-042). Verified by an e2e that focuses tables at
  each edge and checks that no overlay intersects them.

## R13. Testing and visual review

- **Decision**:
  - unit tests for the history (grouping, limit, redo branch, clean state, clearing);
  - component tests for the new components (combobox, in-place editing, EmptyState, cards, sort,
    recents, Move dialog);
  - e2e tests for each user story with axe on every new state (SC-006);
  - the existing e2e suites updated only where elements moved (SC-008);
  - a manual WCAG 2.2 checklist (2.4.11, 2.5.7, 2.5.8, 3.2.6) and a visual review against the
    reference with screenshots at 1440 × 900 and 1024 × 768, recorded in
    `checklists/visual-review.md`;
  - perf: undo and redo on the 100-table fixture within 100 ms (SC-002), in the existing perf suite.
- **Rationale**: Constitution V.5, V.8; SC-005 and SC-006 need recorded evidence.
