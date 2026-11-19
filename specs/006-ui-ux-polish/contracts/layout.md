# Contract: layout, components and states

The visual contract the implementation and the visual review (`checklists/visual-review.md`) check
against. All values are design tokens ([research R9](../research.md)); the reference is the
SchemaForge Figma starter (`01-dashboard.svg`, `02-database-editor.svg`). WCAG 2.2 AA applies to
every state (FR-043).

## 1. App header (every route; FR-001, FR-004, FR-005)

64 px, navy (`sf-navy`), full width, landmark `banner`.

| Left | Centre | Right |
| --- | --- | --- |
| Gold mark (`sf-gold`, decorative) + "SchemaForge" (`h1` on the dashboard and auth pages; a link to `/` when signed in, to `/editor` when signed out) | Signed in: navigation `nav` "Main" with "Projects" (current page marked `aria-current="page"`) and, in a project, its name | Help ("Keyboard shortcuts" in the editor; "Help" with sign-in guidance on auth pages), always the first item on the right (WCAG 3.2.6); then the account menu, or Sign in / Sign up |

## 2. Editor bar (editor only; FR-003, FR-011)

48 px, white, bottom border (`sf-divider`).

- **Left**: File menu; breadcrumb `nav` "Breadcrumb" with an ordered list: "Projects" (link, signed
  in) / "<project name>" (`aria-current="page"`), or the file name for a local model; save status
  ("Saved", "Saving…", "Unsaved changes", conflict).
- **Right**: Undo and Redo (icon buttons with names and their shortcuts in `aria-keyshortcuts` and
  the tooltip), Validate (status button, as today's "Valid" badge), Generate SQL (primary, blue), and
  for a server project History and Run in sandbox.

## 3. Editor body

| Region | Width | Content |
| --- | --- | --- |
| Modeling Tools rail | 224 px | heading "Modeling Tools"; card-style buttons with icon and label: Add Table, Add Column, Create Relation, Search Nodes, Auto Layout (FR-025). Below 1024 px: icons only, labels as accessible names and tooltips |
| Canvas | remaining | background `canvas`; table cards: navy header with the name (in-place editable), rows with PK/FK badges (`sf-amber-text` on a tint), name and type (muted); empty state centred (§5); minimap bottom-right, zoom controls bottom-left, both inside the focus inset (FR-042) |
| Properties panel | 288 px | summary card first (FR-027), then collapsible sections Columns, Keys, Indexes, Relationships (FR-028), each a disclosure button with `aria-expanded` |

## 4. Dashboard (FR-030 – FR-036)

Page background `sf-background`; content max width 1240 px, centred.

1. Heading `h1` "Projects" with the subheading "How can we help you design?" style from the
   reference, and the wide search field under it (label "Search projects"; Q5).
2. Quick actions (Q4): cards New project, Import file, Open local file, and "Continue <name>" when a
   recent project exists; each a button or link with an icon tile.
3. "Recent" (up to 4 cards), when there are any.
4. Tabs Projects / Archived (as today), sort control (`select` "Sort by": Last edited, Name, Created;
   a direction toggle with its state in its name), the result count (polite).
5. Project cards in a responsive grid (min 280 px): name (the link; whole card clickable through
   the link's area), "Edited <relative time>" (`time` with the exact value in `title` and
   `dateTime`), "Revision <n>", and the actions menu button "Actions for <name>".

Cards: white, radius `card` (12 px), border `card-border`, padding 24 px, focus ring on the link.

## 5. Empty states (FR-007)

`EmptyState`: icon tile (64 px, `sf-surface-muted`), heading (`h2` or `h3` by context), one
sentence, up to two actions.

| Where | Heading | Actions |
| --- | --- | --- |
| No projects | "No projects yet" | New project; Import file |
| No archived projects | "Nothing archived" | — |
| No search results | "No projects match "<query>"" | Clear search |
| Empty canvas | "Start your schema" (visible, not only the accessible description) | Add Table; Open a file |
| No sandbox runs | "No runs in the last 24 hours" | Run in sandbox |
| No revisions | "No saved revisions yet" | — |

## 6. Loading states (FR-008)

`Skeleton` blocks shaped like the content (cards, table rows, panel sections), `aria-hidden`, with
one visually hidden `role="status"` message ("Loading projects…", "Opening the project…",
"Loading SchemaForge…"). No animation under `prefers-reduced-motion`.

## 7. Dialogs and panels (FR-006)

The sandbox panel, revision history, relationship dialog, Move dialog and the existing dialogs use
one panel style: white, radius `card`, `popover` shadow, a header with the title and a close button,
24 px padding. The sandbox panel keeps its tabs and behaviour (feature 005).

## 8. Relationship dialog (FR-021 – FR-024)

Opened prefilled from a table menu, a column menu, the Modeling Tools or a drag. Shows a summary
sentence (research R7) under the column choices, updated as they change, in a polite live region.

## 9. Move dialog (FR-041)

Title "Move <table>"; four arrow buttons (24 px grid step; names "Move left", …); X and Y number
fields; "Done". Each move is one undoable change.

## 10. Breakpoints

- **≥ 1280 px**: the layout above.
- **1024 – 1279 px**: properties panel 272 px; dashboard grid 3 columns.
- **< 1024 px**: rails collapse to icons; panels can be toggled; the dashboard grid has 2 or
  1 columns. Nothing overlaps; no horizontal scrolling of the page.
