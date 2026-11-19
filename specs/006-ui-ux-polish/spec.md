# Feature Specification: UI/UX polish

**Feature Branch**: `006-ui-ux-polish`

**Created**: 2026-11-19

**Status**: Draft

**Input**: User description: "UI/UX polish for SchemaForge. Visual design: match the SchemaForge reference (navy header, light gray canvas, white cards, blue accents, consistent spacing, typography, icons, empty and loading states) across dashboard, editor, sign-in and sandbox. Editor usability: undo/redo for every model change (Ctrl+Z / Ctrl+Shift+Z, history limit), inline editing of table and column names on the canvas, faster column entry (Enter adds the next column, type picker with search), clearer relationship creation, a cleaner properties panel. Dashboard and navigation: project cards with last-edited time, sort and search, recent projects, consistent header navigation between dashboard, editor and sandbox, breadcrumbs. Keep all existing behaviour, contracts, keyboard access and the strict CSP. Out of scope: new backend features, dark mode."

## Current UI audit (2026-11-19)

The running app was compared at 1440 × 900 with the reference designs (`01-dashboard.svg`,
`02-database-editor.svg` and `design-tokens.json` of the SchemaForge Figma starter) and with WCAG
2.2 AA. The design tokens already hold the reference palette (navy, gold, blue, page gray, amber).
The automated accessibility checks of the end-to-end suites report 0 violations; the gaps below
are what they don't cover. Each gap is addressed by the requirements listed with it.

**Reference**: an 86 px navy header with the gold SchemaForge mark; a 62 px bar under it with
breadcrumbs ("Projects / E-Commerce Schema") and the primary actions (Validate Schema, Generate
SQL); a Modeling Tools rail with card-style tool buttons (Add Table, Add Column, Create Relation,
Search Nodes, Auto Layout); a light gray canvas; table cards with a navy header, PK/FK badges and
types in muted text; a properties panel that summarises the selection (table, column count,
primary key, relationship count, schema status). The dashboard has a hero heading ("How can we help
you design?"), a wide search field and six quick-action cards with icon tiles. Cards are white with
12 px corners and a light border.

| ID | Area | Gap in the current UI | Addressed by |
| --- | --- | --- | --- |
| V1 | Header | 48 px tall and crowded: on a server project one row holds File, Open, Save, Generate SQL, the project name and save status, Valid, History, Run in sandbox, help and the account menu. No secondary bar, no breadcrumbs. | FR-001 – FR-004 |
| V2 | Navigation | From the editor, the only way back to the projects is the account menu > Projects. | FR-003, FR-004 |
| V3 | Dashboard | Three action cards and a table of projects (name, last modified, revision, actions), not project cards. Search exists; the list is sorted newest first only; no sort control, no recent projects, no hero search. | FR-030 – FR-036 |
| V4 | States | Empty states are plain text ("No projects yet…"); the empty canvas has an accessible description but no visible hint; loading states are plain text ("Opening the project…", "Loading SchemaForge…"). | FR-007, FR-008 |
| V5 | Modeling Tools | Table, Relationship and Auto-layout only; no Add Column, no Search Nodes. | FR-025, FR-026 |
| V6 | Properties panel | One long form with no summary of the selection. | FR-027, FR-028 |
| V7 | Sign-in, sign-up | The header has no gold mark and no way back to the editor. | FR-001, FR-005 |
| V8 | Sandbox | The sandbox panel has its own look, different from the other panels. | FR-006 |
| E1 | Editing | No undo or redo. | FR-010 – FR-015 |
| E2 | Editing | Table and column names can be edited only in the properties panel, not on the canvas. | FR-016, FR-017 |
| E3 | Editing | The column type is chosen from a plain list without search; Enter doesn't add the next column. | FR-018 – FR-020 |
| E4 | Relationships | Created by dragging small handles or through the Relationship dialog; the dialog isn't offered where the user is working. | FR-021 – FR-024 |
| A1 | WCAG 2.5.8 Target Size | The canvas attribution link is 51 × 13 px. (The 12 × 12 px connection handles are covered by the equivalent-control exception, the Relationship dialog.) | FR-040 |
| A2 | WCAG 2.5.7 Dragging Movements | Moving a table needs a drag or the keyboard; there is no single-pointer, non-drag way. | FR-041 |
| A3 | WCAG 3.2.6 Consistent Help | Help (keyboard shortcuts) is in the editor header only, not on the dashboard or the sign-in pages. | FR-005 |
| A4 | WCAG 2.4.11 Focus Not Obscured | The minimap and zoom controls can cover a focused table at the canvas edges (to verify). | FR-042 |

Sign-in already offers browser autofill (email, current password) and allows pasting (WCAG 3.3.8
holds).

## Clarifications

### Session 2026-11-19

- Q: When a user types in a field (a name, a default value), how many undo steps does that produce? → A: One step per committed change (Enter, leaving the field, or choosing a value), not per keystroke.
- Q: Should the undo history survive a page reload? → A: No: it is kept in memory only and cleared on reload.
- Q: How tall should the header and the editor's action bar be? → A: Header 64 px, editor bar 48 px.
- Q: Which quick-action cards should the dashboard show? → A: New project, Import file, Open local file, plus "Continue <most recent project>" when there is one.
- Q: Where should the dashboard's search field be? → A: A wide search field under the page heading, as in the reference, filtering the project cards.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Undo and redo every model change (Priority: P1)

A user designing a schema makes a mistake (deletes the wrong column, moves a table, renames the
wrong thing) and takes it back with Ctrl+Z (Cmd+Z on macOS), then reapplies it with Ctrl+Shift+Z
(Cmd+Shift+Z). Every change to the model can be undone and redone, in order, from the keyboard,
the header and the command palette.

**Why this priority**: Without undo every slip costs manual repair, and users hesitate to try
things. It's the most-requested missing editing basic (E1).

**Independent Test**: Make a sequence of different changes (add a table, add a column, rename,
set a primary key, add a relationship, move a table, delete a column), undo all of them, confirm
the model is exactly the starting model, redo all, confirm it is exactly the final model.

**Acceptance Scenarios**:

1. **Given** a model with a table, **When** the user deletes a column and presses Ctrl+Z, **Then**
   the column is back with all its properties, in its old position, and a polite announcement says
   what was undone ("Undid: delete column email").
2. **Given** the user has undone two changes, **When** they press Ctrl+Shift+Z twice, **Then** both
   changes are reapplied in order.
3. **Given** the user has undone a change, **When** they make a new change, **Then** the undone
   changes can no longer be redone.
4. **Given** focus is in a text field (a name, a default value), **When** the user presses Ctrl+Z,
   **Then** the field's own text undo applies, not the model's.
5. **Given** a server project, **When** the user undoes a change, **Then** the result is saved by
   autosave like any other change, and undoing back to the last saved state shows the project as
   saved.
6. **Given** a read-only (archived) project, **When** the user presses Ctrl+Z, **Then** nothing
   changes and undo is unavailable.

---

### User Story 2 - A consistent SchemaForge look and navigation everywhere (Priority: P1)

A user moves between the dashboard, the editor, the sandbox and the sign-in pages and sees one
product: the same navy header with the SchemaForge mark, the same light gray page, white cards,
blue actions, spacing, type and icons. In the editor a bar under the header shows where they are
("Projects / E-Commerce Schema") and the main actions (Validate, Generate SQL, Run in sandbox),
and one click on "Projects" takes them back to their project list.

**Why this priority**: It matches the agreed reference design and removes the crowded header and
the hidden way back (V1, V2, V7, V8), the most visible gaps.

**Independent Test**: Visit the dashboard, open a project, open the sandbox panel, sign out, open
sign-in. On each, confirm the same header, mark, colours, card style and help location, and that
the breadcrumb links back to the projects in one click.

**Acceptance Scenarios**:

1. **Given** a signed-in user in a server project, **When** they look at the editor, **Then** the
   header holds the mark, the main navigation (Projects, Editor) and the account menu, and a second
   bar holds the breadcrumb ("Projects / <project name>"), the save status and the primary actions.
2. **Given** the editor, **When** the user activates "Projects" in the breadcrumb, **Then** they are
   on the dashboard (after the usual unsaved-changes question, if any).
3. **Given** the dashboard, sign-in, sign-up or editor, **When** the user looks for help, **Then**
   it is at the same place in the header on every page (WCAG 3.2.6).
4. **Given** a local (signed-out) model, **When** the user looks at the editor, **Then** the
   breadcrumb shows the file name, and no server-only action is offered.
5. **Given** any page, **When** colours, spacing and type are checked, **Then** they come from the
   design tokens only.

---

### User Story 3 - Faster editing on the canvas (Priority: P2)

A user builds a table quickly: they double-click (or press F2 on) a table's name on the canvas to
rename it in place, press Enter after a column to start the next one, and pick the type by typing
part of its name ("varc" → varchar).

**Why this priority**: These remove most trips to the properties panel during the most frequent
task, entering columns (E2, E3).

**Independent Test**: Create a table and enter ten columns with names and types using only the
keyboard on the canvas and the column editor; confirm each is saved with the right name and type.

**Acceptance Scenarios**:

1. **Given** a table on the canvas, **When** the user double-clicks its name (or focuses the table
   and presses F2), **Then** the name becomes editable in place; Enter applies it, Escape restores
   the old name, and an invalid name shows the same message as the properties panel.
2. **Given** a column on the canvas, **When** the user double-clicks its name or presses F2 on it,
   **Then** it is renamed in place the same way.
3. **Given** the user is editing a column's name, **When** they press Enter, **Then** the name is
   applied and a new column is added after it with its name field focused; Escape on an empty new
   column removes it.
4. **Given** the column type field, **When** the user types part of a type's name, **Then** the
   list shows only matching types, arrow keys move through them and Enter chooses one.
5. **Given** any of these, **When** the user presses Ctrl+Z, **Then** the change is undone as one
   step.

---

### User Story 4 - A dashboard that finds projects quickly (Priority: P2)

A signed-in user lands on the dashboard and sees their projects as cards with the name, when it
was last edited and its revision, can sort them (last edited, name, created) and search, sees the
projects they opened most recently at the top, and starts new work from quick-action cards.

**Why this priority**: The dashboard is the first screen after sign-in; cards, sorting and recent
projects make returning work faster (V3).

**Independent Test**: With eight projects, sort by name and by last edited, search for one, open
two, return, and confirm they appear first under "Recent".

**Acceptance Scenarios**:

1. **Given** projects, **When** the dashboard loads, **Then** each is a card with its name, the time
   it was last edited ("2 hours ago", with the exact date and time available) and its revision,
   and the cards are keyboard-reachable links with an actions menu (rename, duplicate, archive).
2. **Given** the sort control, **When** the user chooses "Name", "Last edited" or "Created",
   **Then** the cards are ordered that way and the choice is kept the next time.
3. **Given** the wide search field under the page heading, **When** the user types, **Then** only
   matching projects are shown (recent ones included), and a polite message says how many match.
4. **Given** the user opened projects before, **When** they return to the dashboard, **Then** up to
   4 recently opened projects are shown first, most recent first; archived or deleted ones are not.
5. **Given** no projects, **When** the dashboard loads, **Then** an illustrated empty state explains
   what a project is and offers "New project" and "Import file".
6. **Given** the projects are loading, **When** the dashboard is shown, **Then** placeholder cards
   show where the projects will appear, and the page says it is loading.

---

### User Story 5 - Clearer relationships and a cleaner properties panel (Priority: P2)

A user creates a relationship from where they are: from a table's or a column's menu ("Add
relationship from orders.user_id"), from the Modeling Tools, or by dragging between tables, and
the dialog already has the source filled in. The properties panel first shows a summary of the
selection (columns, primary key, relationships, issues) and groups the details in collapsible
sections.

**Why this priority**: Relationship creation today is hard to discover (E4) and the panel is a long
form (V6).

**Independent Test**: Create a foreign key from a column's menu in three steps, without dragging;
confirm the dialog was prefilled and the relationship is drawn.

**Acceptance Scenarios**:

1. **Given** a column, **When** the user chooses "Add relationship" from its menu, **Then** the
   relationship dialog opens with that table and column as the source.
2. **Given** the user drags from one table to another, **When** they release, **Then** the same
   dialog opens with both tables filled in.
3. **Given** a selected table, **When** the properties panel shows it, **Then** a summary (column
   count, primary key, relationship count, validation status) comes first and the sections
   (columns, keys, indexes, relationships) can be collapsed and remember their state.
4. **Given** nothing is selected, **When** the panel is shown, **Then** it summarises the model
   (table, column and relationship counts, validation status) and how to start.

---

### User Story 6 - Every canvas action without dragging or hidden focus (Priority: P2)

A user who can't drag, or who uses a keyboard or a pointer with a small range of movement, moves
tables, creates relationships and uses every control, and never loses sight of the focused element.

**Why this priority**: WCAG 2.2 AA is a project rule (Constitution VIII); A1, A2 and A4 are open.

**Independent Test**: Move a table to a chosen position with single clicks only, check every target
size and that a focused table at each canvas edge stays visible.

**Acceptance Scenarios**:

1. **Given** a table, **When** the user chooses "Move…" from its menu, **Then** they can move it with
   on-screen arrow buttons or by entering a position, without dragging (WCAG 2.5.7).
2. **Given** any page, **When** target sizes are measured, **Then** every interactive target is at
   least 24 × 24 px or meets a WCAG 2.5.8 exception.
3. **Given** a table at the canvas edge, **When** it receives focus, **Then** no control or overlay
   hides it (WCAG 2.4.11).

---

### Edge Cases

- **Undo after a save conflict, a restore or reloading the latest revision**: the history is
  cleared, because the model was replaced; undo is unavailable until the next change.
- **Undo across opening another model or project**: history belongs to the open model and is
  cleared when another is opened or a new one is started.
- **History limit reached**: the oldest change is dropped; the user can still undo the most recent
  100.
- **Undoing a change that produced validation issues**: validation runs again; issues follow the
  model.
- **Inline rename to a name that already exists or is invalid**: the edit stays open with the error
  (as in the properties panel); Escape restores the old name; nothing is applied.
- **Enter on the last column while a type is not chosen**: the new column is added with the default
  type, as the Add column button does today.
- **Recent projects of another user on a shared browser**: recents are kept per signed-in user and
  never shown to another account.
- **A recent project that was deleted or archived**: it is left out of "Recent" without an error.
- **Very long project or table names**: truncated with an ellipsis on cards and in the breadcrumb,
  with the full name available as text (tooltip and accessible name).
- **Small windows**: below 1024 px wide, the rails collapse to icons with labels available, and the
  dashboard grid wraps to fewer columns; nothing overlaps.
- **Reduced motion**: placeholder animations and transitions are not shown when the user prefers
  reduced motion.

## Requirements *(mandatory)*

### Functional Requirements

**Visual design and navigation**

- **FR-001**: Every page (dashboard, editor, sandbox panel, sign-in, sign-up, not-found) MUST use
  one shared header, 64 px tall: navy, with the gold SchemaForge mark and name, the main navigation
  and the account area (V1, V7).
- **FR-002**: Every colour, spacing step, radius, shadow, font size and icon size MUST come from the
  design tokens; none may be hard-coded in a component (Constitution VIII.3). The tokens MUST cover
  the reference values: navy header, page gray, white cards with 12 px corners and a light border,
  blue actions, gold accent, muted text.
- **FR-003**: The editor MUST show a 48 px bar under the header with a breadcrumb ("Projects / <project
  name>", or the file name for a local model), the save status, and the primary actions: Validate,
  Generate SQL and, for a server project, Run in sandbox and History (V1).
- **FR-004**: The header MUST offer the same navigation between the dashboard and the open project on
  every page where it applies; "Projects" goes back to the dashboard in one activation, asking about
  unsaved changes first as today (V2).
- **FR-005**: Help (keyboard shortcuts, and on the sign-in pages a short help text) MUST be at the
  same place in the header on every page (WCAG 3.2.6; A3).
- **FR-006**: The sandbox panel, the revision history and the dialogs MUST use the same panel and
  card styles as the rest of the app (V8).
- **FR-007**: Every list or canvas that can be empty MUST show a visible empty state with a short
  explanation and the next action: no projects, no archived projects, no search results, empty
  canvas, no sandbox runs, no revisions (V4).
- **FR-008**: Every place that loads data MUST show a loading state shaped like the content (cards,
  rows, panel) that is announced to assistive technology, instead of plain text (V4).
- **FR-009**: Icons MUST come from one set, have a text label or an accessible name, and never be
  the only carrier of meaning.

**Undo and redo**

- **FR-010**: Every change to the model (tables, columns, keys, indexes, relationships, names,
  properties, positions, auto-layout, imported or pasted content) MUST be undoable and redoable.
  Viewport changes (pan, zoom, selection) MUST NOT be.
- **FR-011**: Undo MUST be Ctrl+Z (Cmd+Z on macOS); redo MUST be Ctrl+Shift+Z (Cmd+Shift+Z) and
  Ctrl+Y on Windows. Both MUST also be in the editor bar and the command palette, and be disabled
  when there is nothing to undo or redo.
- **FR-012**: The history MUST keep the last 100 changes; a change that consists of several steps
  (for example a drag that moves several tables, or auto-layout) MUST be one entry. Typing in a
  field MUST make one entry per committed change (Enter, leaving the field, or choosing a value),
  never one per keystroke.
- **FR-013**: Each undo or redo MUST be announced politely ("Undid: rename table customer") and the
  focus MUST stay where it is, or move to the restored item when the focused item was removed.
- **FR-014**: When focus is in a text field, Ctrl+Z and Ctrl+Shift+Z MUST act on that field's text,
  not on the model.
- **FR-015**: Undo and redo MUST respect the existing save rules: an undone change is a change
  (autosave saves it; local models become unsaved), returning to the saved state shows the model as
  saved, and read-only projects allow neither. The history MUST be cleared when the model is
  replaced (open, new, restore, reload after a conflict) and is kept in memory only, so a page
  reload also clears it.

**Faster editing**

- **FR-016**: Table names MUST be editable in place on the canvas by double-click or F2, with Enter
  to apply, Escape to cancel, and the same validation messages as the properties panel (E2).
- **FR-017**: Column names MUST be editable in place on the canvas the same way (E2).
- **FR-018**: While a column name is being edited (on the canvas or in the panel), Enter MUST apply
  it and add a new column after it, focused for typing; Escape on a new, still-empty column MUST
  remove it (E3).
- **FR-019**: The column type field MUST let the user filter the list of types by typing, move with
  the arrow keys and choose with Enter, following the WAI-ARIA combobox pattern (E3).
- **FR-020**: Each in-place edit and each Enter-adds-column step MUST be one undo entry.

**Relationships and the properties panel**

- **FR-021**: The relationship dialog MUST be offered from a table's menu and a column's menu, with
  that table (and column) prefilled as the source (E4).
- **FR-022**: Dragging from one table to another MUST open the same dialog with both tables filled
  in; dragging MUST remain optional.
- **FR-023**: The dialog MUST explain, in words, the relationship it will create ("Each order has
  one user; a user has many orders") from the chosen columns and keys, and MUST NOT state a
  cardinality the constraints don't enforce (Constitution VIII.4).
- **FR-024**: A newly created relationship MUST be selected and announced, and its line MUST be
  visible on the canvas.
- **FR-025**: The Modeling Tools MUST include Add Column (to the selected table) and Search Nodes
  (find a table or column by name and focus it), alongside Add Table, Create Relation and Auto
  Layout, as labelled buttons (V5).
- **FR-026**: Search Nodes MUST list matching tables and columns as the user types and move focus to
  the chosen one on the canvas.
- **FR-027**: The properties panel MUST start with a summary of the selection (table: column count,
  primary key, relationship count, validation status; nothing selected: model counts and status)
  (V6).
- **FR-028**: The panel's details MUST be grouped in collapsible sections (Columns, Keys, Indexes,
  Relationships) whose open or closed state is kept for the user.

**Dashboard**

- **FR-030**: Projects MUST be shown as cards with the name, the time since the last edit (with the
  exact date and time available) and the revision, in a responsive grid (V3).
- **FR-031**: Each card MUST be one link to the project plus an actions menu with the existing
  actions (rename, duplicate, archive or restore), all reachable by keyboard.
- **FR-032**: The user MUST be able to sort by last edited (default), name and created, ascending or
  descending, and the choice MUST be kept for the user across visits.
- **FR-033**: A wide search field under the page heading (as in the reference) MUST filter the
  project cards, recent ones included, by project name as the user types, keep the current sort
  and announce the number of matches.
- **FR-034**: Up to 4 recently opened projects MUST be shown first under "Recent", most recently
  opened first, remembered for the signed-in user in this browser only; archived and missing
  projects MUST be left out.
- **FR-035**: The dashboard MUST offer quick actions as cards with icon tiles: New project, Import
  file, Open local file, and, when the user has opened a project before, "Continue <most recent
  project>", which opens it.
- **FR-036**: The Projects and Archived views MUST keep their current behaviour and use the same
  cards.

**Accessibility (WCAG 2.2 AA)**

- **FR-040**: Every interactive target MUST be at least 24 × 24 CSS px or meet a WCAG 2.5.8
  exception, including the canvas attribution (A1).
- **FR-041**: Moving a table MUST be possible without dragging, with a single pointer, through
  "Move…" (arrow buttons and a position) in its menu (WCAG 2.5.7; A2).
- **FR-042**: No overlay (minimap, zoom controls, toasts, panels) MUST hide a focused element; the
  canvas MUST scroll a focused table into the visible area (WCAG 2.4.11; A4).
- **FR-043**: All new controls MUST be operable by keyboard alone with a visible focus indicator
  and correct names, roles and states, and MUST pass the automated accessibility checks with 0
  violations in every state they add.

**Kept as is**

- **FR-050**: All existing behaviour MUST keep working: every existing command, shortcut and
  keyboard path, file and project formats, API contracts, saving and autosave, conflict handling,
  validation, SQL export, the sandbox and the revision history.
- **FR-051**: The strict content security policy MUST stay unchanged (no inline scripts or styles,
  no new origins), and no new backend endpoint or data field may be required.

### Key Entities

- **Change history**: the ordered list of the last 100 model changes of the open model, each with a
  short description for announcements, and the position of the current state in it. Lives only in memory in the open editor; cleared when the model is replaced or the page is
  reloaded.
- **Recent project entry**: a project ID and the time it was last opened, per signed-in user, kept in
  this browser only (at most 4 shown).
- **Dashboard preferences**: the chosen sort and direction, and the panel sections' open or closed
  state, per signed-in user in this browser.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100 % of model change types can be undone and redone: after any sequence of up to 100
  changes, undoing all restores the exact starting model and redoing all restores the exact final
  model.
- **SC-002**: Undo and redo take effect immediately (within 0.1 s) on a model of 100 tables and
  1,000 columns.
- **SC-003**: A user can create a table with 10 named and typed columns using only the keyboard in
  under 60 seconds, and in at least 40 % fewer key presses and pointer actions than today.
- **SC-004**: From any page, the user reaches the dashboard in 1 activation and an open project's
  sandbox, SQL export or history in at most 2.
- **SC-005**: In a review against the reference designs, the header, page background, cards, actions
  and type match on every page (dashboard, editor, sandbox, sign-in, sign-up), and 0 colours outside
  the design tokens are found in components.
- **SC-006**: 0 automated accessibility violations in every new or changed state, and a manual WCAG
  2.2 check of 2.4.11, 2.5.7, 2.5.8 and 3.2.6 finds 0 failures.
- **SC-007**: With 50 projects, a user finds a named project by search or sort in under 10 seconds,
  and a recently opened one with a single activation.
- **SC-008**: All existing automated tests keep passing with only changes of where elements are
  found, not of what the product does.

## Assumptions

- The reference designs are the design direction, not pixel specifications: proportions, colours,
  card style and layout follow them; exact sizes may differ where accessibility or content requires.
  The header is 64 px and the editor bar 48 px (the reference's 86 px and 62 px would take 148 px
  off the canvas on every screen). The font stays the product's current font; the reference's font
  is a placeholder.
- The users are the existing ones (designers of database schemas, signed in or working with local
  files); no new roles.
- Recent projects and preferences are kept in the browser, not on the server, because the feature
  adds no backend capability. Another browser starts without them.
- The history limit of 100 changes is per open model and is not saved with the model.
- The existing light theme is the only theme; dark mode is out of scope.
- Desktop browsers at 1024 px wide and up are the main target; smaller windows must stay usable but
  are not redesigned.
- Existing end-to-end tests may need new ways to find elements (for example after the header
  change); their expectations about behaviour stay.
