# Implementation Plan: Full-page SQL Worksheet

**Branch**: `019-worksheet-snowsight-ui` | **Date**: 2026-12-29 | **Spec**: [spec.md](spec.md)

## Summary

Replace the feature 018 worksheet dialog with a full-page route `/projects/{id}/worksheet`: an
object explorer, worksheet tabs, a statement-aware CodeMirror editor and a bottom panel with
Results / Query details / History. Frontend only (`apps/web`); `worksheetApi.ts` and every server
component are untouched.

## Technical Context

- **Language/Version**: TypeScript 5.9, React 19, Zustand 5, Tailwind 4 (static classes only).
- **Editor**: CodeMirror 6 in an open shadow root with constructed style sheets (feature 018 S2).
- **Icons**: lucide-react (already a dependency). No new dependencies.
- **Testing**: Vitest (unit), Playwright + axe (e2e `ui-sql-worksheet.spec.ts`, stubbed stack).
- **Constraints**: production CSP (`style-src 'self'`, no inline styles: pane sizes are applied via
  CSSOM `element.style`, which CSP does not govern), WCAG 2.2 AA, keyboard-only operation.

## Constitution Check

- VIII.3 design tokens only: all colours from `index.css` tokens; no third-party branding. PASS.
- VII.2 no user SQL persisted: tabs and history live in memory only. PASS.
- IV.6 sandbox boundary: unchanged (no API change). PASS.

## Design

### Routing (`src/app/navigation.ts`, `src/App.tsx`)
- New route `{ name: "worksheet", projectId }` for `/projects/{id}/worksheet`; `safeNext` accepts it.
- `ProjectRoute` takes `view: "editor" | "worksheet"`; once the project is open, `worksheet` renders
  `WorksheetPage`. A navigation subscription closes the worksheet (ends the session) when the route
  leaves the worksheet; the existing document-source subscription and `pagehide` stay.
- `sandbox.worksheet` command and a new dashboard card item "Open SQL Worksheet" navigate there.

### Pure helpers (`src/app/worksheet/`)
- `statements.ts`: `splitStatements(sql)` honouring quotes, `"ident"`, `$tag$` bodies, `--` and
  `/* */` comments; `statementAt(list, pos)`.
- `resultTools.ts`: `typeCategory`, `sortRows`, `columnStats`, `toCsv`, `toTsv`.
- `explorer.ts`: `buildExplorer(sessionTables, model)` (PK/FK by name from the loaded revision),
  `filterExplorer(tables, query)`.

### Store (`worksheetStore.ts`)
- Keeps session lifecycle as in 018 (`open`, `close`, `end`, `endOnUnload`, `tick`).
- Adds per-project in-memory `tabs` (id, title, sql, result, error, details) and `history` (≤ 50),
  `activeTabId`, `newTab`, `renameTab`, `closeTab`, `selectTab`, `setSql`, `run(target?)` where
  target is `{ sql, offset }` (offset of the sent text in the tab, for marking errors), `cancel`,
  `reopen(historyId)`. One running query per page (`running`, `runningTabId`).

### Components (`src/components/worksheet/`)
- `WorksheetPage.tsx` – header (`AppHeader`), toolbar (schema context, revision, session time, Run /
  Cancel, End session), tabs, splitters, states.
- `Splitter.tsx` – `role="separator"` with `aria-valuenow/min/max`, pointer drag + arrow keys.
- `ObjectExplorer.tsx` – tree (`role="tree"`), search, click/double-click insert, PK/FK icons.
- `WorksheetTabs.tsx` – tablist with rename (inline input) and close.
- `ResultsGrid.tsx` – sortable grid, copy, stats panel, status bar, CSV.
- `QueryDetails.tsx`, `HistoryList.tsx`.
- `sqlEditor.ts` – adds statement gutter markers, current-statement highlight, `insert`,
  `runTarget()`, `setDoc`.

## Project Structure

```text
apps/web/src/app/worksheet/{statements,resultTools,explorer,worksheetStore}.ts
apps/web/src/components/worksheet/{WorksheetPage,Splitter,ObjectExplorer,WorksheetTabs,ResultsGrid,QueryDetails,HistoryList}.tsx
apps/web/src/components/worksheet/sqlEditor.ts
apps/web/tests/unit/app/worksheet/*.test.ts
apps/web/tests/e2e/ui-sql-worksheet.spec.ts
```
Removed: `WorksheetDialog.tsx`, `WorksheetResults.tsx` (`resultSummary` moves to `resultTools.ts`).
