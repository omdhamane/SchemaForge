# Quickstart run: Visual Database Modeling Editor (MVP 1)

**Task**: T105 · **Date**: 2026-11-06 · **Commit**: `b543d43` plus the uncommitted Phase 9 changes
· **Run by**: Claude Code (agent) for Om Dhamane

**Machine (reference laptop)**: Windows 11 Enterprise 10.0.26100, 11th Gen Intel Core i5-1135G7 @
2.40 GHz (8 logical cores), 16 GB RAM, Node.js 24 LTS, pnpm 10, Playwright Chromium 156.0.8078.4
and Firefox.

## Automated validation

| Command                                            | Expected                                         | Result                                                                                                      |
| -------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `pnpm contracts:check`                             | No diff                                          | [x] Pass: generated code and perf fixture up to date                                                        |
| `pnpm --filter contracts test`                     | All pass                                         | [x] Pass: 105 tests (2 files), incl. the perf fixture contract test                                         |
| `pnpm --filter design-tokens test`                 | All pass                                         | [x] Pass: 58 tests                                                                                          |
| `pnpm --filter web test -- --coverage`             | All pass; ≥ 80 % lines in `src/domain`, `src/app` | [x] Pass: 434 tests (33 files); lines `src/app` 93.6 %, `src/domain` 99.3 %                                 |
| `pnpm --filter web e2e`                            | All pass; 0 axe violations                       | [x] Pass: 110 tests, Chromium + Firefox, including axe scans (`a11y.spec.ts`, every story, every dialog)    |
| `pnpm --filter web perf`                           | `perf.json` within targets                       | [x] Pass: 3 of 3 runs within all targets (details below)                                                    |
| `pnpm lint && pnpm typecheck && pnpm format:check` | Clean                                            | [x] Pass                                                                                                    |

Notes:

- One full e2e run had a Firefox timeout in `a11y.spec.ts` (populated editor + three axe scans took
  just over 30 s under full parallel load). The spec now allows 60 s per test; the next full run
  passed 110/110.
- `pnpm audit --audit-level high`: no high or critical findings. Two below the gate, both in
  development tools only: `minimatch` (moderate, via ESLint) and `deepmerge` (low, via the shadcn
  CLI). Neither ships in the bundle.

## Performance (SC-003 – SC-005)

Suite: `apps/web/tests/perf/perf.spec.ts` on
`packages/contracts/fixtures/canonical-schema/v1/perf/large-100t-1000c.json` (100 tables, 1,000
columns, 142 foreign keys), production build, Chromium, 1600 × 900 window. Each latency is measured
in the page from the input event's timestamp to the first painted frame showing the result; 5
samples after one warm-up (open and auto-layout: 3 samples each, every one in a fresh page). The
**worst** sample must meet the budget. Run locally, not in CI (CI's perf job is report-only).

Runs at 2026-11-06T12:27:19Z, 12:27:50Z and 12:28:20Z (`perf.json` of each run):

| Criterion | Measurement                                                  | Budget  | Median (runs 1 / 2 / 3)   | Worst (runs 1 / 2 / 3)    | Result   |
| --------- | ------------------------------------------------------------ | ------- | ------------------------- | ------------------------- | -------- |
| SC-004    | Ctrl+O → visible tables rendered with validation status      | 3000 ms | 280 / 307 / 253 ms        | 287 / 352 / 282 ms        | [x] Pass |
| SC-005    | Shift+L → new positions applied (100 tables)                 | 2000 ms | 758 / 780 / 801 ms        | 843 / 814 / 887 ms        | [x] Pass |
| SC-005    | Overlapping tables after auto-layout (all 100, saved layout) | 0       | 0 / 0 / 0                 | –                         | [x] Pass |
| SC-003    | Click a table → selected in Properties                       | 100 ms  | 56 / 65 / 55 ms           | 62 / 89 / 64 ms           | [x] Pass |
| SC-003    | Ctrl+Arrow → view panned                                     | 100 ms  | 42 / 81 / 41 ms           | 44 / 94 / 45 ms           | [x] Pass |
| SC-003    | Mouse wheel → view zoomed                                    | 100 ms  | 33 / 29 / 37 ms           | 42 / 41 / 38 ms           | [x] Pass |
| SC-003    | `+` / `-` → view zoomed                                      | 100 ms  | 29 / 30 / 67 ms           | 33 / 43 / 69 ms           | [x] Pass |
| SC-003    | Pointer move while dragging → table follows                  | 100 ms  | 53 / 43 / 43 ms           | 56 / 54 / 49 ms           | [x] Pass |
| SC-003    | Rename a column + Enter → canvas and validation updated      | 500 ms  | 31 / 42 / 39 ms           | 35 / 50 / 47 ms           | [x] Pass |

Informational (no budget): ELK worker round-trip 572–617 ms of the auto-layout time; Fit view →
all 100 tables rendered (grid layout) 169–292 ms.

Observations:

- During development, one earlier run measured auto-layout at a 1,985 ms median and 2,200 ms worst,
  a miss. The next five runs, on the same code, measured 0.64 – 0.89 s. The outlier looks like
  machine load; T101 therefore made no speculative optimization and added a
  `schemaforge:auto-layout:worker` performance measure for profiling. Re-run if the laptop is busy.
- Pan and select stay under 100 ms in every run but come within 6–11 ms of it in run 2; there is
  little headroom on this laptop.
- **Gap found and fixed (FR-060):** after auto-layout, the 100-table diagram was 3,952 × 11,752 px.
  In a 1,056 × 852 px canvas, Fit view would need about 7 % zoom, below the 10 % minimum (also the
  file format's `zoomPercent` minimum), so it showed 71 of 100 tables. Fixed by folding tall layers
  into side-by-side columns ([ADR-0003](../../../docs/adr/0003-fold-tall-layers-after-auto-layout.md)).

### Re-run after the fold (2026-11-06T12:40:34Z, 12:41:05Z, 12:41:38Z)

The layout is now 4,992 × 3,992 px; Fit view shows **100 of 100** tables in all three runs (the
perf suite now fails otherwise). All targets still pass:

| Criterion | Measurement                                          | Budget  | Worst (runs 1 / 2 / 3) | Result   |
| --------- | ---------------------------------------------------- | ------- | ---------------------- | -------- |
| SC-004    | Open → visible tables rendered                       | 3000 ms | 301 / 328 / 340 ms     | [x] Pass |
| SC-005    | Auto-layout (incl. fold)                             | 2000 ms | 1085 / 979 / 1337 ms   | [x] Pass |
| SC-005    | Overlapping tables after auto-layout                 | 0       | 0 / 0 / 0              | [x] Pass |
| FR-060    | Tables shown by Fit view after auto-layout           | 100     | 100 / 100 / 100        | [x] Pass |
| SC-003    | Select / pan / wheel zoom / key zoom / drag          | 100 ms  | ≤ 76 ms in every run   | [x] Pass |
| SC-003    | Column edit → canvas and validation updated          | 500 ms  | 43 / 40 / 40 ms        | [x] Pass |

Auto-layout is slower than in the first three runs (worst 0.81 – 0.89 s then); the ELK worker
time also varied (567 – 815 ms), so most of the difference looks like machine load, but it should
be watched against the 2 s budget.

## Manual smoke scenarios

Driven by the agent in the Claude Browser pane (Chromium) against `vite preview` (production
build with CSP), plus the automated specs that exercise the same steps. Items that need a person
are listed at the end.

| #   | Scenario                     | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| –   | Run the editor               | [x] Navy header, Modeling Tools (left), grid canvas, Properties (right), status badge "Valid". No console warnings or CSP violations during the session                                                                                                                                                                                                                                                                                                             |
| 1   | Tables & keys (US-1)         | [x] `T` twice created `customer` and `order`; renaming `order` to `Customer` was rejected with "Name already in use". `id bigint` identity added to both and set as PK → Nullable unchecked and disabled ("Primary key columns are always NOT NULL")                                                                                                                                                                                                                  |
| 2   | Relationship (US-2)          | [x] `R` on `order` → form pre-selects parent key `customer_pkey (id)` and pairs `customer_id`; 1:N edge. With `customer_id` nullable the parent end is **optional**; after setting NOT NULL it is **mandatory** (FR-052; the quickstart text now says to set NOT NULL first). Unique constraint on `customer_id` → one-to-one. Type changed to `text` → FK kept, error SF-V062 "customer_id (text) and id (bigint) have incompatible types". Also `us2-relationships.spec.ts` |
| 3   | Validation focus (US-4)      | [x] Default `random()` → SF-V040. Canvas panned until `customer` was off screen; `Enter` on the issue → table centered, selected in Properties, error highlight on the table, focus on the affected column's field. Also `us4-validation.spec.ts`                                                                                                                                                                                                                      |
| 4   | Save/open (US-3)             | [x] Automated: `us3-save-open.spec.ts` (save, reopen identical, Save as, refused `formatVersion: 2` leaves the model unchanged, download/upload fallback) and the SC-002 round-trip contract tests (save → open → save byte-identical over all fixtures). [x] Native Chrome save/open dialogs and the `git diff --no-index` comparison by hand: done by Om Dhamane: pass (see below)                                                       |
| 5   | Layout separation (US-5)     | [x] Automated: `us5-canvas.spec.ts` scenario 4 (drag/move then save → only `layout` differs; Shift+L → schema unchanged). Browser pane: Shift+L on the scenario model → no overlapping tables. Perf suite: 0 overlaps for 100 tables                                                                                                                                                                                                                                 |
| 6   | Keyboard only (US-6)         | [x] Automated with real key presses and no pointer: `us6-keyboard.spec.ts` (Tab/F6 to regions, arrows between tables, Shift+Arrow move, `R`, `Enter` on an issue, save; one Tab leaves the canvas; `T` in a name field inserts a letter), in Chromium and Firefox. [x] Hands-on keyboard-only pass by a person: pass (see below)                                                                                                                                               |
| 7   | View is not a change (FR-087) | [x] Automated: `us3-save-open.spec.ts` and `us5-canvas.spec.ts` scenario 5 (pan/zoom after save or open → no unsaved-changes state; opening another file asks nothing)                                                                                                                                                                                                                                                                                             |

### Still needs a person

Run by Om Dhamane on 2026-11-08/09, Chrome on the primary Windows machine, editor served by the
local Compose stack (`http://127.0.0.1:8090`).

- [x] Scenario 4 with the real Chrome file dialogs: saved `a.schemaforge.json`, reloaded, reopened
      (identical diagram), saved as `b.schemaforge.json`; `git diff --no-index` printed nothing.
      **Pass.**
- [x] Scenario 6 hands-on, keyboard only (no pointer): new model, tables and columns, primary keys,
      relationship form, arrow navigation, Shift+Arrow move, issue focus, shortcuts dialog, save.
      **Pass.**
- [x] Screen-reader spot check with NVDA in Chrome: tables, columns, relationships and validation
      issues announced clearly (FR-091). **Pass.**
- [x] SC-001: a colleague who had never seen SchemaForge built three tables with primary keys and
      two relationships, without help or documentation, in **3 min 40 s** (target under 5 min).
      **Pass.**
- [x] Fit-view gap after auto-layout of large models: fixed (ADR-0003).
