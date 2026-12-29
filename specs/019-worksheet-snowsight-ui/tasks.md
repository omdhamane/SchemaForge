# Tasks: Full-page SQL Worksheet

**Input**: [spec.md](spec.md), [plan.md](plan.md)

## Phase 1: Foundation

- [X] T001 Add the `worksheet` route, title and `safeNext` support in apps/web/src/app/navigation.ts (+ navigation.test.ts cases)
- [X] T002 [P] Statement splitter in apps/web/src/app/worksheet/statements.ts with unit tests
- [X] T003 [P] Result helpers (type category, sort, stats, CSV/TSV, summary) in apps/web/src/app/worksheet/resultTools.ts with unit tests
- [X] T004 [P] Explorer model and filter in apps/web/src/app/worksheet/explorer.ts with unit tests

## Phase 2: US1 – Full-page worksheet (P1)

- [X] T005 Extend worksheetStore.ts with tabs, history, run targets; update worksheetStore.test.ts
- [X] T006 Editor: gutter run markers, current-statement highlight, insert, runTarget, setDoc in sqlEditor.ts
- [X] T007 Splitter.tsx (pointer + keyboard separator)
- [X] T008 WorksheetPage.tsx layout, toolbar, session states; responsive stacking
- [X] T009 Wire route in App.tsx (ProjectRoute view, close on leave), command navigates; remove WorksheetDialog/WorksheetResults

## Phase 3: US2 – Explorer and tabs (P2)

- [X] T010 ObjectExplorer.tsx (tree, search, icons, insert)
- [X] T011 WorksheetTabs.tsx (new, rename, close, switch)
- [X] T012 Dashboard card "Open SQL Worksheet" item (ProjectCard, Dashboard, App)

## Phase 4: US3 – Results, details, history (P3)

- [X] T013 ResultsGrid.tsx (type icons, sort, copy, stats panel, status bar, CSV)
- [X] T014 QueryDetails.tsx and HistoryList.tsx

## Phase 5: Polish

- [X] T015 Update apps/web/tests/e2e/ui-sql-worksheet.spec.ts for the page (axe + CSP in each state)
- [X] T016 Run format, lint, typecheck, web unit tests and the worksheet e2e spec
