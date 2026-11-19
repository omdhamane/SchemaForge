# Quickstart run: UI/UX polish

**Feature**: [spec.md](../spec.md) · **Guide**: [quickstart.md](../quickstart.md) · **Task**: T060

Run on 2026-11-19, branch `006-ui-ux-polish`, Windows 11, Node and pnpm from the repository's
toolchain. The request for Phases 5 – 9 limited verification to the five commands below, so
`tools\verify.cmd full` and the stack suites were **not run here**; CI runs them. T060 stays open
until they have run and been recorded.

| Step | Command | Result |
| --- | --- | --- |
| Formatting | `pnpm format:check` | Pass |
| Lint (ESLint, stylelint) | `pnpm lint` | Pass |
| Types | `pnpm typecheck` | Pass |
| Web unit and component tests | `pnpm --filter web test` | Pass: 72 files, 937 tests |
| Web e2e (Chromium, Firefox; production build, production CSP) | `pnpm --filter web e2e` | Pass: 142 passed, 14 skipped (`@stack` / `@services`, which run in the container suites) |
| Full verification | `tools\verify.cmd full` | Not run (outside the requested verification) |
| Stack e2e (`@stack`: ui-us2-shell, ui-us4-dashboard and the mvp2 suites) | `pnpm --filter web e2e:container` | Not run; left to CI |
| Performance (undo/redo, SC-002) | `pnpm --filter web perf` | Not run; left to CI (report-only) |

Failures met and fixed during the run, before the final passing run:

- `a11y.spec.ts` "keyboard focus is always visible": the first header control is now Keyboard
  shortcuts (Phase 4; fixed then).
- `a11y.spec.ts` "delete confirmation": a new relationship is selected (FR-024), and Delete prefers
  a selected relationship. The setup now clicks the table first.
- `ui-us1-undo.spec.ts`: removing an untouched new column on blur moved "Add column" under the
  pointer. The removal now waits for the click.
- `us5-canvas.spec.ts` "auto-layout": clicking a table panned the view to clear the minimap. Pointer
  clicks no longer pan; keyboard focus still does.

The "after" screenshots (T056) were taken against the Compose stack with the web image rebuilt
from this branch (`docker compose up --build -d --wait web identity-service`, sign-up limit raised
in the process environment).
