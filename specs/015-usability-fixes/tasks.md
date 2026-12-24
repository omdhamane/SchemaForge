# Tasks: Usability fixes

## Phase 1: Setup

- [X] T001 Spec, checklist, plan, tasks; `.specify/feature.json` → `specs/015-usability-fixes`.

## Phase 2: Foundational

- [X] T002 project-service: migration `DeleteProject` (`delete_project` function), `DeleteAsync` and `OverviewAsync` in `IProjectRepository`, `ProjectStore`, `ProjectsService`, endpoints `DELETE /api/v1/projects/{projectId}` and `GET /api/v1/projects/overview`.
- [X] T003 [P] `packages/contracts/openapi/projects.v1.yaml`: delete and overview; contract tests in `services/project-service/tests/ProjectService.ContractTests`; integration and unit tests.
- [X] T004 sandbox-orchestrator `DELETE /api/v1/projects/{projectId}/sandbox`; `sandbox.v1.yaml`; unit tests.
- [X] T005 api-gateway: delete route (orchestrator first, then project-service) and overview route; tests.
- [X] T006 `infra/compose/verify-isolation.mjs`: delete and overview for user B.

## Phase 3: US1 (P1) – scrolling

- [X] T007 [US1] `PageShell` and its use in Dashboard, AuthPages; ADR-0002 amendment.

## Phase 4: US2 (P1) – Manage schemas

- [X] T008 [US2] projects API client: `overview()`, `remove()`; store actions.
- [X] T009 [US2] `components/manage/ManageSchemas.tsx`, `DeleteSchemaDialog.tsx`; route `/schemas`; links in header and dashboard.
- [X] T010 [P] [US2] Vitest for the view and the dialog.

## Phase 5: US3 (P2) – search

- [X] T011 [US3] `components/dashboard/SchemaSearch.tsx` combobox; Vitest.

## Phase 6: US4 (P2) – overflow

- [X] T012 [US4] Data grid widths, truncation, sticky header, horizontal scroll.
- [X] T013 [US4] Audit dialogs, cards and panels; fixes.
- [X] T014 [US4] e2e `ui-overflow.spec.ts`, `ui-manage-schemas.spec.ts`, `ui-schema-search.spec.ts`, `ui-page-scroll.spec.ts` (stubbed APIs, axe).

## Phase 7: Polish

- [X] T015 Run format, lint, typecheck, unit tests of changed packages, the new e2e specs and the isolation suite.

## As built

- T002: `delete_project(owner, project)` is a SECURITY DEFINER function (migration
  `20261223120000_DeleteProject`) granted to `projects_app` only; the runtime role still can't
  DELETE revisions or projects directly (MigrationTests). Overview is one SQL query over the latest
  revision's document (tables, rows) plus the revision count and total size.
- T005: the gateway's existing `GET /api/v1/projects/*` proxy already serves `/overview`; only the
  DELETE route is new (orchestrator cleanup first, a non-204 there is logged, then project-service).
- T007: `PageShell` became two class constants in `components/shell/PageScroll.ts`
  (`PAGE_COLUMN`, `PAGE_MAIN`), used by Dashboard, Manage schemas, AuthPages, NotFoundPage and
  `PageLoading`.
- T008: a separate `manageStore` (overview list) next to the dashboard's `projectsStore`; each
  change reloads the overview.
- T012: column widths by type (boolean, number, date/time, text/JSON), values truncated with the
  full value in `title`, sticky header row and number column, the grid scrolls both ways.
- T013: dialogs (`dialog.tsx`, `alert-dialog.tsx`) cap their height at the window and scroll, and
  their children may shrink (`*:min-w-0`); long names wrap anywhere in dialog titles and notices;
  the project card's menu button lost its negative margins; on small screens the header shows the
  account as an icon and "Help" as an icon (names unchanged); the dashboard's name dialog form is
  `display: contents` so its footer doesn't overflow the form.
- T014: `tests/e2e/support/overflow.ts` (`expectNoOverflow`) and `support/stubbedProjects.ts`.
- T015: the isolation suite (`infra/compose/verify-isolation.mjs`, Docker) and the Testcontainers
  contract/integration tests run in CI only.
