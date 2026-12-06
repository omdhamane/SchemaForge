# Quickstart: validate the UI tweaks bundle

Prerequisites: `pnpm install`; Python env for `services/schema-engine` (`uv sync`).

| Check | Command | Expected |
| --- | --- | --- |
| Format | `pnpm format:check` | clean |
| Lint | `pnpm lint` | clean |
| Types | `pnpm typecheck` | clean |
| Web unit/component/contract | `pnpm --filter web test` | all pass, incl. semantic fixtures `v004-*` |
| Engine | `cd services/schema-engine; uv run pytest` | all pass, incl. the same fixtures |
| E2E (affected) | `pnpm --filter web exec playwright test <specs> --project=chromium` | pass |

Manual scenarios (see [spec.md](spec.md)):

1. Add a table, rename it "Customer": the Issues panel shows no SF-V004. Rename it "Order": SF-V004
   "reserved word". Name a column "unit price": SF-V004 "needs quoting".
2. Hover a table header for half a second: the tooltip shows name, columns, PK and relationships.
   Press Esc: it closes and the table stays selected. Tab to the canvas: the focused table's
   tooltip opens at once.
3. The minimap in the bottom-right corner is 120 × 90 px.
4. Click "Collapse Modeling Tools" and "Collapse Properties": the canvas widens. Reload: both stay
   collapsed. Expand them again.
5. Dashboard and editor show "Schemas", "New schema" and similar; no "Project" text remains.
