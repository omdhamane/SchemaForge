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
2026-11-19 from `main` at f9bdf68 plus PR #15's branch, which changes no UI; `after` on 2026-11-19
from branch `006-ui-ux-polish` with Phases 1 – 9, web image rebuilt).

| State | Before (T002) | After (T056) | Differences from the reference, with the reason |
| --- | --- | --- | --- |
| Dashboard, empty | [1440](screenshots/before/dashboard-empty-1440.jpg) · [1024](screenshots/before/dashboard-empty-1024.jpg) | [1440](screenshots/after/dashboard-empty-1440.jpg) · [1024](screenshots/after/dashboard-empty-1024.jpg) | Hero heading and wide search as in the reference. The reference's six quick-action cards are reduced to the actions that exist (New project, Import file, Open local file, and Continue when there is a recent project; clarification Q4). The empty state is an EmptyState card with Create your first project / Import a file. |
| Dashboard, with projects | [1440](screenshots/before/dashboard-projects-1440.jpg) · [1024](screenshots/before/dashboard-projects-1024.jpg) | [1440](screenshots/after/dashboard-projects-1440.jpg) · [1024](screenshots/after/dashboard-projects-1024.jpg) | Project cards (radius 12, border card-border) in a responsive grid, sort control and direction button. "Recent" appears only after projects are opened (none in this capture: the projects were imported through the API). Header is 64 px instead of 86 px (clarification Q3). |
| Editor, empty | [1440](screenshots/before/editor-empty-1440.jpg) · [1024](screenshots/before/editor-empty-1024.jpg) | [1440](screenshots/after/editor-empty-1440.jpg) · [1024](screenshots/after/editor-empty-1024.jpg) | Visible "Start your schema" empty state on the diagram background. The editor bar (48 px instead of the reference's 62 px, Q3) holds File, Open and Save next to the breadcrumb, because they have no other home. |
| Editor, two tables | [1440](screenshots/before/editor-tables-1440.jpg) · [1024](screenshots/before/editor-tables-1024.jpg) | [1440](screenshots/after/editor-tables-1440.jpg) · [1024](screenshots/after/editor-tables-1024.jpg) | Navy table headers, PK/FK badges in amber on a tint, types in muted mono text, as in the reference. Card-style Modeling Tools rail (224 px vs 222 px). Zoom controls bottom-left, minimap bottom-right. |
| Editor, table selected | [1440](screenshots/before/editor-selected-1440.jpg) · [1024](screenshots/before/editor-selected-1024.jpg) | [1440](screenshots/after/editor-selected-1440.jpg) · [1024](screenshots/after/editor-selected-1024.jpg) | Properties starts with the summary card (selected table, columns, primary key, relationships, schema status) like the reference, then the collapsible sections. The panel is 288 px (reference 276 px), the token size. |
| Sandbox panel | [1440](screenshots/before/sandbox-1440.jpg) · [1024](screenshots/before/sandbox-1024.jpg) | [1440](screenshots/after/sandbox-1440.jpg) · [1024](screenshots/after/sandbox-1024.jpg) | The panel keeps its tabs and behaviour (feature 005) and takes the shared panel style (card radius, popover shadow, 24 px padding). It remains a dialog, as in feature 005. |
| Sign-in | [1440](screenshots/before/sign-in-1440.jpg) · [1024](screenshots/before/sign-in-1024.jpg) | [1440](screenshots/after/sign-in-1440.jpg) · [1024](screenshots/after/sign-in-1024.jpg) | The shared header with the gold mark and Help first on the right (3.2.6). The product name links to the editor when signed out. |
| Sign-up | [1440](screenshots/before/sign-up-1440.jpg) · [1024](screenshots/before/sign-up-1024.jpg) | [1440](screenshots/after/sign-up-1440.jpg) · [1024](screenshots/after/sign-up-1024.jpg) | Same header as sign-in. |

## WCAG 2.2 manual checks (quickstart §6.2, §6.4)

| Criterion | Check | Result |
| --- | --- | --- |
| 2.4.11 Focus Not Obscured | Focus a table at each canvas edge | Pass (automated, Chromium and Firefox): `tests/e2e/ui-us6-a11y.spec.ts` focuses tables placed at the four corners of a large model and a table on screen but under the zoom controls; each is panned fully clear of the zoom controls, minimap and attribution. Not repeated by hand. |
| 2.5.7 Dragging Movements | Move a table with single clicks only | Pass (automated): the table menu → Move… dialog moves a table with single clicks (arrow buttons, X/Y fields); each move undoes separately. Also Shift+Arrow and the Properties X/Y fields. |
| 2.5.8 Target Size | Every interactive target ≥ 24 × 24 px or excepted | Pass (automated) for the editor with two tables and a column, and the sign-in page: no visible interactive element under 24 × 24 px. The React Flow attribution link now has a 24 px minimum target. Connection handles (12 px) stay under the equivalent-control exception (the relationship dialog). The dashboard (stack-only) was checked on the screenshot, not measured. |
| 3.2.6 Consistent Help | Help at the same place on every page | Pass (automated): help is the first item on the right of the header in the editor, dashboard, sign-in, sign-up and not-found pages (`AppHeader.test.tsx`, `ui-us6-a11y.spec.ts`; `ui-us2-shell.spec.ts` on the stack). |
| Reduced motion | No skeleton animation or transitions | By code review: the skeleton pulse and the section chevron use `motion-safe:` only; no other new animation. Not checked with the OS setting. |
| Keyboard only | Every new control operable, visible focus | Partly automated: the 10-column keyboard flow (`ui-us3-editing.spec.ts`), F2 in place, the type combobox, undo/redo shortcuts, Search Nodes (Ctrl+Shift+F) and Shift+F10 for the table menu. The column menu (… in Properties) is a regular Tab stop. No screen-reader pass was done. |

## Performance (SC-002)

Measured on 2026-11-19 on this laptop (Intel Core i5-1135G7, 4 cores / 8 threads, 16 GB, Windows
11), Chromium via `pnpm --filter web perf -g "undo"` against the production build. The 100-table /
1,000-column fixture; 20 keyboard moves of one table, then each undone and redone. Each time runs
from the key event to the frame after the table has visibly moved. Three runs, all passing:

| Measurement | Run 1 | Run 2 | Run 3 | Budget |
| --- | --- | --- | --- | --- |
| Undo, p95 | 39 ms | 35 ms | 35 ms | 100 ms |
| Undo, median / max | 31 / 40 ms | 30 / 38 ms | 31 / 36 ms | |
| Redo, p95 | 36 ms | 36 ms | 39 ms | 100 ms |
| Redo, median / max | 27 / 37 ms | 29 / 39 ms | 31 / 42 ms | |

All samples are under 43 ms, well within the budget. Raw samples of the last run are in
`apps/web/test-results/undo-perf.json` (not committed).

## Keyboard entry (SC-003)

| Flow | Key presses and pointer actions | Time |
| --- | --- | --- |
| Before: table with 10 named, typed columns | Not measured before the change (no baseline was recorded) | — |
| After | 244 key presses, no pointer (`ui-us3-editing.spec.ts`: F6 to the canvas, T, name, then per column: name, Enter, Esc, Tab to Type, type, Enter, Shift+Tab back, Enter) | 10 – 13 s in Chromium, 16 – 22 s in Firefox, as automated (not human typing speed) |
