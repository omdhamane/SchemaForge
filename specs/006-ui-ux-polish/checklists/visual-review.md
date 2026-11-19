# Visual and accessibility review: UI/UX polish

**Feature**: [spec.md](../spec.md) · **Contracts**: [layout.md](../contracts/layout.md) ·
**Guide**: [quickstart.md](../quickstart.md) §6

Evidence for SC-002, SC-003, SC-005 and SC-006 (Constitution V.8). Filled in as the phases land.

## Reference

The SchemaForge Figma starter, kept outside the repository (it isn't project source):
`%USERPROFILE%\Downloads\SchemaForge_Figma_Starter\` with `01-dashboard.svg` (project landing
page), `02-database-editor.svg` (modeling workspace) and `design-tokens.json` (navy `#06234B`,
page `#F4F5F7`, card white, action `#0078A8`, text `#20232A`, muted `#64748B`, accent `#F0B323`,
border `#E0E5EC`; radius card 12, input 8). Its font (Arial) is a placeholder; the product keeps
Geist.

## Screenshots (quickstart §6.1)

States at 1440 × 900 and 1024 × 768: dashboard (empty, with projects), editor (empty, two tables,
a table selected), sandbox panel, sign-in, sign-up. Captured with
[screenshots/capture.mjs](screenshots/capture.mjs) against the Compose stack (`before` on
2026-11-19 from `main` at f9bdf68 plus PR #15's branch, which changes no UI).

| State | Before (T002) | After (T056) | Differences from the reference, with the reason |
| --- | --- | --- | --- |
| Dashboard, empty | [1440](screenshots/before/dashboard-empty-1440.jpg) · [1024](screenshots/before/dashboard-empty-1024.jpg) | | |
| Dashboard, with projects | [1440](screenshots/before/dashboard-projects-1440.jpg) · [1024](screenshots/before/dashboard-projects-1024.jpg) | | |
| Editor, empty | [1440](screenshots/before/editor-empty-1440.jpg) · [1024](screenshots/before/editor-empty-1024.jpg) | | |
| Editor, two tables | [1440](screenshots/before/editor-tables-1440.jpg) · [1024](screenshots/before/editor-tables-1024.jpg) | | |
| Editor, table selected | [1440](screenshots/before/editor-selected-1440.jpg) · [1024](screenshots/before/editor-selected-1024.jpg) | | |
| Sandbox panel | [1440](screenshots/before/sandbox-1440.jpg) · [1024](screenshots/before/sandbox-1024.jpg) | | |
| Sign-in | [1440](screenshots/before/sign-in-1440.jpg) · [1024](screenshots/before/sign-in-1024.jpg) | | |
| Sign-up | [1440](screenshots/before/sign-up-1440.jpg) · [1024](screenshots/before/sign-up-1024.jpg) | | |

## WCAG 2.2 manual checks (quickstart §6.2, §6.4)

| Criterion | Check | Result |
| --- | --- | --- |
| 2.4.11 Focus Not Obscured | Focus a table at each canvas edge | |
| 2.5.7 Dragging Movements | Move a table with single clicks only | |
| 2.5.8 Target Size | Every interactive target ≥ 24 × 24 px or excepted | |
| 3.2.6 Consistent Help | Help at the same place on every page | |
| Reduced motion | No skeleton animation or transitions | |
| Keyboard only | Every new control operable, visible focus | |

## Performance (SC-002)

| Measurement | Result | Budget |
| --- | --- | --- |
| Undo, 100-table / 1,000-column fixture, p95 | | 100 ms |
| Redo, same fixture, p95 | | 100 ms |

## Keyboard entry (SC-003)

| Flow | Key presses and pointer actions | Time |
| --- | --- | --- |
| Before: table with 10 named, typed columns | | |
| After | | |
