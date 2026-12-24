# Implementation Plan: Usability fixes

**Branch**: `015-usability-fixes` | **Date**: 2026-12-23 | **Spec**: [spec.md](./spec.md)

## Technical Context

- Web: React 19, zustand, Tailwind (static CSS only, strict CSP), Radix dialogs, Vitest, Playwright
  with axe.
- project-service: .NET, minimal APIs, EF Core + PostgreSQL, roles `projects_owner` (migrator) and
  `projects_app` (runtime; revisions append-only).
- sandbox-orchestrator: .NET, runs in PostgreSQL, API sessions in Redis (per-owner active set).
- api-gateway: Fastify; routes in `src/routes.ts`.
- Contracts: `packages/contracts/openapi/projects.v1.yaml`, `sandbox.v1.yaml`.

## Design

1. **Scrolling** – a `PageShell` layout: `flex h-full flex-col` with the header and a
   `main` that is `min-h-0 flex-1 overflow-y-auto`; dashboard, Manage schemas and the auth pages use
   it. The document never scrolls; ADR-0002 gains an amendment.
2. **Delete** – migration `DeleteProject`: function `delete_project(p_owner uuid, p_project uuid)
   RETURNS boolean`, `SECURITY DEFINER`, `SET search_path = public`, deleting the revisions then the
   project row of that owner; `REVOKE ALL … FROM PUBLIC`, `GRANT EXECUTE … TO projects_app`.
   `IProjectRepository.DeleteAsync`, `ProjectsService.DeleteAsync` (404 rules as for every
   operation), endpoint `DELETE /{projectId}` → 204.
3. **Overview** – `IProjectRepository.OverviewAsync(owner)`: one SQL query over projects and
   revisions (count, sum of size_bytes, table and row counts of the latest document via jsonb).
   Endpoint `GET /api/v1/projects/overview`.
4. **Sandbox cleanup** – orchestrator `DELETE /api/v1/projects/{projectId}/sandbox` (owner = token
   subject): ends the owner's active API sessions of that project, deletes finished runs and
   cancels queued/running ones; 204. Gateway: a dedicated `DELETE /api/v1/projects/:projectId`
   route that calls the orchestrator first (failures logged, never block), then proxies to
   project-service.
5. **Manage schemas** – route `/schemas` (`manage`), `ManageSchemas.tsx` table; actions reuse the
   projects store; `DeleteSchemaDialog` (type the name). Header and dashboard links.
6. **Search combobox** – `SchemaSearch.tsx` (ARIA 1.2 combobox, `aria-activedescendant`), results
   from the store's projects filtered by the query, max 8, "Show all n".
7. **Overflow** – data grid: `table-fixed`, per-type widths, `truncate` cells with `title`,
   sticky `thead`, horizontal scroll container. Shared e2e helper `expectNoOverflow(page)`; spec
   `ui-overflow.spec.ts` at 1280, 1440 and 375 px.

## Constitution Check

- IV.8 CSP: no inline styles; all layout by static classes.
- I.4: ADR-0002 amended; the delete function is recorded in the migration and data model notes.
- Security: delete and overview are owner-scoped; another owner's ID gives 404 (isolation suite).

## Analysis (2026-12-23)

- HIGH (fixed): FR-009 originally covered delete only; the new overview endpoint lists data too, so
  the isolation suite also checks that B's overview never contains A's project.
- HIGH (fixed): SC-009 of feature 004 (revisions immutable) conflicts with deleting revisions; the
  clarification limits deletion to the `SECURITY DEFINER` function and the migration test keeps
  asserting that `DELETE FROM revisions` is refused for the runtime role.
- MEDIUM (kept): the isolation suite and contract tests need Docker; they run in CI only.
