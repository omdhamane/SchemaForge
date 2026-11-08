# Quickstart & Validation Guide: Visual Database Modeling Editor (MVP 1)

How to prove the feature works once implemented. Commands assume the repository root.
Details live in [data-model.md](data-model.md) and [contracts/](contracts/).

## Prerequisites

- Node.js 24 LTS
- pnpm 10 — not installed on the primary machine yet. Install per user (no admin rights):

  ```bash
  npm.cmd install -g pnpm
  ```

- Chromium-based browser for full save behavior; Firefox/Safari exercise the fallback.
- No Docker (Constitution Article X temporary amendment; each feature carries a
  "Compose verification pending" item).

## Setup

```bash
pnpm install
```

```bash
pnpm exec playwright install chromium firefox
```

## Run the editor

```bash
pnpm --filter web dev
```

Open the printed local URL. Expected: navy header, Modeling Tools panel (left), grid canvas,
Properties panel (right), validation status badge reading "Valid".

## Automated validation

| Command | Proves | Expected |
|---|---|---|
| `pnpm contracts:check` | Generated types/validator match `canonical-schema.v1.json` (III.4) | No diff |
| `pnpm --filter contracts test` | Every fixture behaves per [canonical-schema-v1.md](contracts/canonical-schema-v1.md#fixture-contract) | All pass |
| `pnpm --filter design-tokens test` | Allowed color pairs meet WCAG contrast | All pass |
| `pnpm --filter web test -- --coverage` | Domain rules, cardinality, serializer round-trip, commands | All pass; ≥ 80 % lines in `src/domain`, `src/app` |
| `pnpm --filter web e2e` | US-1 … US-6 journeys + axe scans | All pass; 0 axe violations |
| `pnpm --filter web perf` | SC-003 – SC-005 on `perf/large-100t-1000c.json` | Report in `apps/web/test-results/perf.json` within targets |
| `pnpm lint && pnpm typecheck && pnpm format:check` | Coding standards (VI) | Clean |

## Manual smoke scenarios

1. **Tables & keys (US-1)**: Press `T` twice, name tables `customer` and `order`; try renaming
   `order` to `Customer` → rejected with "name already in use". Add `id bigint identity` to both
   and set as PK → columns become NOT NULL.
2. **Relationship (US-2)**: Add `order.customer_id bigint` and clear Nullable (NOT NULL); press
   `R`, choose `customer_id → customer (customer_pkey)` → 1:N edge, parent end mandatory (it is
   optional while `customer_id` is nullable, FR-052). Add a unique
   constraint on `customer_id` → edge becomes 1:1. Change `customer_id` to `text` → FK stays,
   error SF-V062 appears.
3. **Validation focus (US-4)**: Set default `random()` on a column → SF-V040. Pan the table off
   screen, activate the issue with `Enter` → table is centered, selected, column highlighted.
4. **Save/open (US-3)**: `Ctrl+S`, save as `demo.schemaforge.json`; reload page; `Ctrl+O` the file
   → identical diagram. Save again to a second file and compare: `git diff --no-index a b` → no
   output. Open a `.json` with `"formatVersion": 2` → refused, current model unchanged.
5. **Layout separation (US-5)**: Save, drag a table, save again → only `layout` section differs.
   `Shift+L` → no overlapping tables.
6. **Keyboard only (US-6)**: Repeat 1–4 without a mouse, using `Tab`/`F6` to reach the canvas, arrows
   to move between tables, `Shift+Arrow` to move a table, `R`, `Enter`. Confirm one `Tab` leaves the
   canvas, and that `T` typed in a name field inserts a letter instead of creating a table.
7. **View is not a change (FR-087)**: Open a saved file, pan and zoom, then open another file → no
   unsaved-changes warning.

## Evidence for the PR (Constitution V.8, X.1)

Link the CI run with: unit coverage summary, contract results, Playwright report (incl. axe), and
`perf.json`. Note "Compose verification pending" in the PR description.
