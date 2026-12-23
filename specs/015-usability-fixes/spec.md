# Feature Specification: Usability fixes (scrolling, Manage schemas, search, overflow)

- **Feature Branch**: `015-usability-fixes`
- **Created**: 2026-12-23
- **Status**: Draft
- **Input**: "Usability fixes: 1) Scrolling: the dashboard and other pages don't scroll (ADR-0002 set
  html/body overflow hidden). Make each page's main region scroll … update ADR-0002. 2) Manage
  schemas: a 'Manage schemas' view … permanent delete with a confirmation dialog (type the name),
  which removes the schema and all its revisions and sandbox/API sessions. Add a delete endpoint in
  project-service with owner-only authorization, OpenAPI, contract tests, and the cross-user
  isolation suite extended to delete. 3) Search: … dropdown under the field (accessible combobox …
  capped at 8 results with 'show all'). 4) Overflowing content: … data editor grid … audit every
  dialog, card and panel at 1280 and 1440 px and on small screens; add a visual/e2e check that no
  element overflows its container. Keep keyboard access and WCAG 2.2 AA."

## Context

- ADR-0002 replaced Radix's scroll lock (inline styles blocked by the strict CSP) with
  `html, body { height: 100%; overflow: hidden }`. Pages taller than the window (dashboard, sign-in
  on small screens) can't be scrolled at all.
- Projects (feature 004) can be renamed, duplicated and archived; nothing is ever deleted, and the
  runtime database role can't delete revisions (SC-009 of 004).
- Sandbox runs and API sessions (features 005, 013) are kept by the sandbox orchestrator per owner
  and project; runs expire after their retention, API sessions after their lifetime.

## Clarifications

### Session 2026-12-23

- Q: How do pages scroll without document scrolling (ADR-0002)? → A: **Each page is a full-height
  column whose `main` region scrolls** (`min-h-0 flex-1 overflow-auto`, recommended). The document
  still never scrolls, so the scroll-lock stand-in stays valid; the editor keeps its fixed canvas.
- Q: How does a permanent delete reach revisions, which the runtime role can't delete? → A: **A
  `delete_project(owner, id)` database function** owned by the migration role, `SECURITY DEFINER`,
  executable by the runtime role (recommended). The runtime role still can't `DELETE` or `UPDATE`
  revisions directly; the only way is "the owner deletes the whole project".
- Q: Who removes the sandbox runs and API sessions? → A: **The gateway**, on `DELETE
  /api/v1/projects/{id}`: it first asks the sandbox orchestrator to end the caller's API sessions
  and delete the caller's runs for that project (`DELETE /api/v1/projects/{id}/sandbox`, owner-only,
  best effort), then forwards the delete to project-service (recommended: one request from the
  editor, and the orchestrator never needs the deleted project). Runs still queued or running are
  cancelled and expire after their retention.
- Q: Where do tables, rows, revisions and storage size come from? → A: **A new owner-scoped
  `GET /api/v1/projects/overview`** in project-service: every project (active and archived) with
  its revision count, the total size of its stored revisions ("approximate storage") and the table
  and row counts of its latest revision, computed in one query (recommended over storing counts).
- Q: What does "show all" in the search dropdown do? → A: **Closes the dropdown and keeps the
  filtered grid below** (the dashboard already filters by the same query); the grid gets focus.

## User Scenarios & Testing

### User Story 1 – Pages scroll (P1)

1. Given the dashboard taller than the window, When the user scrolls with the wheel or presses
   Page Down / arrow keys in it, Then the main region scrolls and the header stays.
2. The editor canvas, its panels and every dialog behave as before; no CSP violation.

### User Story 2 – Manage schemas (P1)

1. Given a signed-in user, When they choose "Manage schemas" on the dashboard or in the header,
   Then a table lists every schema (active and archived) with tables, rows, revisions, approximate
   storage, created and last edited.
2. Open, Rename, Duplicate, Archive / Restore act as on the dashboard.
3. Delete opens a dialog that requires typing the schema's name; Delete stays disabled until the
   name matches; confirming removes the schema, its revisions, sandbox runs and API sessions, and
   the list says so.
4. Another user's schema can't be deleted: 404, identical to an unknown ID (isolation suite).

### User Story 3 – Search dropdown (P2)

1. Typing in "Search schemas" opens a listbox under the field with up to 8 matches; ↓/↑ move the
   active option, Enter opens it, Esc closes; "No schemas match" when there are none; "Show all n"
   when there are more than 8.

### User Story 4 – Nothing overflows (P2)

1. The data editor grid scrolls horizontally, has a sticky header row and number column, sensible
   column widths, and long values are truncated with the full value as a tooltip.
2. At 1280 and 1440 px and at 375 px, no text or control overflows its dialog, card or panel; an
   e2e check fails on any element wider than its scroll container.

### Edge Cases

- Deleting the schema open in another tab: that tab's next save gets 404 (existing handling).
- Delete while the sandbox orchestrator is down: the schema is still deleted; runs and sessions end
  by their own expiry (logged).
- A name with leading/trailing spaces: the typed name must equal the name exactly.

## Requirements

- **FR-001**: Dashboard, Manage schemas, sign-in and sign-up pages MUST scroll in their `main`
  region by wheel, touch and keyboard; `html`/`body` keep `overflow: hidden`; ADR-0002 updated.
- **FR-002**: `DELETE /api/v1/projects/{projectId}` MUST delete an owned project and all its
  revisions (204) and answer 404 PROJECT_NOT_FOUND for another owner's, unknown or malformed IDs;
  documented in projects.v1.yaml and covered by contract and integration tests.
- **FR-003**: The gateway MUST, before forwarding the delete, ask the orchestrator to end the
  caller's API sessions and delete or cancel the caller's runs of that project.
- **FR-004**: `GET /api/v1/projects/overview` MUST list the owner's projects with `revisions`,
  `storageBytes`, `tables`, `rows`.
- **FR-005**: The Manage schemas view MUST be reachable from the dashboard and the header and offer
  open, rename, duplicate, archive/restore and delete with a type-the-name confirmation.
- **FR-006**: The search field MUST be an ARIA 1.2 combobox with a listbox of at most 8 options,
  arrow keys, Enter, Esc, a "no results" state and "Show all".
- **FR-007**: The data grid MUST truncate long values with a tooltip, scroll horizontally, keep a
  sticky header, and size columns by type.
- **FR-008**: An e2e check MUST fail when an element overflows its container at 1280, 1440 and 375
  px on the dashboard, Manage schemas, the editor with dialogs, and the data editor.
- **FR-009**: The isolation suite MUST include delete (B can't delete A's project; A's project is
  unchanged) and the overview (B never sees A's project).
- **FR-010**: Keyboard access, WCAG 2.2 AA and the strict CSP MUST be kept.

## Success Criteria

- **SC-001**: Every listed page can be scrolled to its last element by keyboard alone.
- **SC-002**: After a delete, the project, its revisions and its runs are gone (integration test).
- **SC-003**: The overflow check reports zero overflowing elements at the three widths.
- **SC-004**: axe reports no violations on the new view, the combobox and the delete dialog.

## Assumptions

- "Approximate storage" is the sum of the stored revision documents' UTF-8 sizes.
- The delete is permanent; there's no undo (the dialog says so).
