---

description: "Task list for 001-visual-schema-editor (Visual Database Modeling Editor, MVP 1)"
---

# Tasks: Visual Database Modeling Editor (MVP 1)

**Input**: Design documents from `specs/001-visual-schema-editor/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: REQUIRED. Constitution V.1 (domain logic test-first), V.4 (contract tests), V.5 (one
e2e per user journey), V.6 (negative security tests). Test tasks come first in each phase and
MUST fail before the matching implementation task starts.

**Organization**: Grouped by user story (spec priorities: US1–US3 = P1, US4–US6 = P2). Every task
cites the requirement IDs it satisfies (Constitution I.2).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: User story label (US1–US6); Setup, Foundational, and Polish tasks have none
- Paths are repository-relative. Abbreviations: `web` = `apps/web`, `contracts` =
  `packages/contracts`, `tokens` = `packages/design-tokens`, `fx` =
  `packages/contracts/fixtures/canonical-schema/v1`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Monorepo, toolchain, CI, and governance scaffolding.

- [X] T001 Write ADR-0001 covering the frontend stack, `canonical-schema.v1` as the single model source, and running semantic validation in TypeScript now with Python parity in feature 003 enforced by shared fixtures, in docs/adr/0001-frontend-stack-and-canonical-model.md (Constitution I.4)
- [X] T002 Create the pnpm workspace root: package.json (`"packageManager": "pnpm@10.x"`, scripts `lint`, `format:check`, `typecheck`, `test`, `contracts:check`, `build`), pnpm-workspace.yaml (`apps/*`, `packages/*`), tsconfig.base.json (`strict: true`, `noUncheckedIndexedAccess: true`, ES2022), .editorconfig (LF, UTF-8), and append `node_modules/`, `dist/`, `test-results/`, `playwright-report/` to .gitignore
- [X] T003 [P] Configure ESLint flat config + Prettier in eslint.config.js and .prettierrc: `@typescript-eslint/no-explicit-any` as error (inline justification required to disable), plus a `no-restricted-syntax` rule banning color literals (`#rgb`, `#rrggbb`, `rgb(`, `hsl(`) and arbitrary Tailwind color classes (`bg-[#`, `text-[#`, `border-[#`) under `apps/web/src/**` (Constitution VI.1, VIII.3)
- [X] T004 [P] Add CODEOWNERS declaring owners for `apps/web/`, `packages/contracts/`, `packages/design-tokens/`, `docs/adr/` (Constitution II.1)
- [X] T005 [P] Add .env.example stating that no environment variables are required for this feature (Constitution IV.7)
- [X] T006 Scaffold `packages/contracts` (packages/contracts/package.json with scripts `generate`, `check`, `test`, and devDependencies `ajv`, `ajv-formats`, `json-schema-to-typescript`, `vitest`, `tsx`) and `packages/design-tokens` (packages/design-tokens/package.json with scripts `build`, `test`)
- [X] T007 Scaffold `apps/web` with Vite + React 19 + TypeScript strict in apps/web/package.json, apps/web/vite.config.ts, apps/web/tsconfig.json, apps/web/index.html, apps/web/src/main.tsx. Dependencies: `@xyflow/react`, `zustand`, `elkjs`, `ulid`, `tailwindcss@4`, `@tailwindcss/vite`; devDependencies `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `fast-check`, `@playwright/test`, `@axe-core/playwright`; workspace deps `contracts`, `design-tokens`
- [X] T008 Initialize shadcn/ui (Radix) in apps/web/components.json and add the primitives button, dialog, alert-dialog, select, input, checkbox, dropdown-menu, tooltip, command under apps/web/src/components/ui/
- [X] T009 [P] Configure Vitest (jsdom, Testing Library, coverage thresholds of 80 % lines on `src/domain/**` and `src/app/**`) in apps/web/vitest.config.ts and apps/web/tests/setup.ts (Constitution V.2)
- [X] T010 [P] Configure Playwright (chromium + firefox projects, webServer = `vite preview`) with an `@axe-core/playwright` helper `expectNoA11yViolations(page)` in apps/web/playwright.config.ts and apps/web/tests/e2e/support/a11y.ts
- [X] T011 Create the CI pipeline in .github/workflows/ci.yml: install → `format:check` → `lint` → `typecheck` → `contracts:check` → unit/contract tests with coverage → build → Playwright e2e + axe → perf suite (report-only; upload `apps/web/test-results/perf.json`) → `pnpm audit --audit-level high` → OSV scanner. Every step except perf is required for merge (Constitution IV.8, V.7)
- [X] T012 [P] Add a strict Content-Security-Policy (`default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self'; object-src 'none'`), injected **only into production builds** by a small Vite plugin in apps/web/vite.config.ts, because the Vite dev server injects `<style>` tags that this policy blocks. No `unsafe-eval`. Add a smoke e2e in apps/web/tests/e2e/csp.spec.ts that runs against `vite preview` and fails on any CSP violation report. It must also confirm early that elkjs runs in its worker without `eval` (R1, R7, IV.8)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Contract, tokens, domain core, store, and shell that every story builds on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

### Contract (canonical-schema.v1)

- [X] T013 Author the JSON Schema (draft 2020-12, `$id` `https://schemaforge.dev/contracts/canonical-schema/v1`, `additionalProperties: false` everywhere) in packages/contracts/canonical-schema/v1/canonical-schema.v1.json, exactly per contracts/canonical-schema-v1.md rules 1–9:
  - root `formatVersion` const `1` and `dialect` const `"postgresql"`
  - ID pattern `^(tbl|col|pk|uq|idx|fk)_[0-9A-HJKMNP-TV-Z]{26}$`, with the prefix matching the kind
  - `dataType` enum of the 20 types
  - `length` integer 1–10485760 | null, `precision` 1–1000 | null, `scale` 0–1000 | null
  - column-ID arrays `minItems: 1`
  - `onDelete`/`onUpdate` enum `NO ACTION, RESTRICT, CASCADE, SET NULL, SET DEFAULT`
  - table/column `name` string `maxLength: 200`; constraint/index/FK `name` string | null
  - `default` string | null `maxLength: 1000`
  - layout `tables` object with table-ID property names → `{ x: integer, y: integer }`
  - `viewport` `{ x: integer, y: integer, zoomPercent: integer 10–400 }`
- [X] T014 Implement codegen in packages/contracts/scripts/generate.ts. It generates TypeScript types with `json-schema-to-typescript` to packages/contracts/generated/ts/types.ts, and an Ajv **standalone** validator (ESM, no runtime compile) to packages/contracts/generated/ts/validate.js + validate.d.ts. Export both from packages/contracts/generated/ts/index.ts. `check` regenerates and fails on `git diff --exit-code packages/contracts/generated` (Constitution III.4, R1)
- [X] T015 [P] Write packages/contracts/tests/fixtures.contract.test.ts. Every `fx/valid/*.json` and `fx/semantic/*.json` passes the generated validator; every `fx/invalid-structure/*.json` fails it; every `semantic/NAME.json` has a `NAME.expected.json` shaped `[{ "code", "targetId" }]` (Constitution V.4)
- [X] T016 [P] Create the base fixtures `fx/valid/minimal.json` (the example in contracts/canonical-schema-v1.md, byte-exact per contracts/serialization.md) and `fx/valid/empty.json`
- [X] T017 [P] Create ≥ 1 invalid-structure fixture per structural rule in fx/invalid-structure/:
  - `wrong-format-version.json` (`formatVersion: 2`)
  - `wrong-dialect.json`
  - `extra-root-property.json`
  - `bad-id-pattern.json`
  - `id-prefix-mismatch.json`
  - `unknown-data-type.json`
  - `length-out-of-range.json`
  - `empty-column-list.json`
  - `bad-fk-action.json`
  - `name-too-long-200.json`
  - `default-too-long.json`
  - `layout-float-coordinate.json`
  - `zoom-percent-out-of-range.json`
  - `zoom-float.json`
  - `not-an-object.json`

### Design tokens

- [X] T018 [P] Write packages/design-tokens/tests/contrast.test.ts. It asserts WCAG ratios ≥ 4.5:1 for these text pairs: white/navy, gold/navy, navy/gold, `blue-text #006A94` on white and `#F4F5F7`, `teal-text #067A76` on white and `#F4F5F7`, `amber-text #8F5E00` on white and `#F4F5F7`. It asserts ≥ 3:1 for the non-text pairs teal/white and focus rings (gold on navy, navy on `#F4F5F7`). It asserts gold is never paired with a light surface (R10, FR-091)
- [X] T019 Create packages/design-tokens/tokens.json with the brand colors navy `#06234B`, gold `#F0B323`, blue `#0078A8`, teal `#078B87`, amber `#A36B00`, background `#F4F5F7`, the text-safe variants `blue-text #006A94`, `teal-text #067A76`, `amber-text #8F5E00`, and semantic aliases (surface, header, focus-ring, error, warning, success). Write the build to dist/tokens.css (CSS variables + Tailwind v4 `@theme`) in packages/design-tokens/scripts/build.ts (FR-001, VIII.3). Then replace the shadcn default theme in apps/web/src/index.css (its `oklch(...)` color literals in `:root`/`.dark`) with mappings to the token variables, so no color literal remains outside packages/design-tokens. Add a lint step (e.g. stylelint `color-no-hex` + `function-disallowed-list`) that fails on color literals in apps/web/src/**/*.css

### Domain core (pure TypeScript, no React)

- [X] T020 [P] Write apps/web/tests/unit/domain/ids.test.ts. It checks that IDs match `^(tbl|col|pk|uq|idx|fk)_[0-9A-HJKMNP-TV-Z]{26}$`, are monotonic within one millisecond, and are deterministic with an injected seed/clock (FR-004)
- [X] T021 Implement the injectable monotonic ULID factory `createIdFactory({ now, random })` with `newId(kind)` in apps/web/src/domain/ids.ts (R3, FR-004)
- [X] T022 [P] Implement the data-type catalog in apps/web/src/domain/dataTypes.ts:
  - the 20 types
  - `acceptsLength` (char, varchar)
  - `acceptsPrecisionScale` (numeric, decimal)
  - `isIntegerType` (smallint, integer, bigint)
  - `baseTypeOf` (`numeric` ≡ `decimal`)
  - `isDateTimeType` (date, time, timestamp, timestamptz)
- [X] T023 Define the in-memory model helpers over the generated types (`Model`, `Table`, `Column`, `PrimaryKey`, `UniqueConstraint`, `Index`, `ForeignKey`, `Layout`), with `emptyModel()` (`formatVersion: 1`, `dialect: "postgresql"`, viewport `{x:0,y:0,zoomPercent:100}`) and lookup helpers, in apps/web/src/domain/model.ts
- [X] T024 [P] Write apps/web/tests/unit/domain/commandCore.test.ts. Applying a command returns a new immutable model and an incremented revision; view-only commands mark themselves `viewOnly` (FR-087); a rejected command returns `{ ok: false, reason }` and leaves the model unchanged
- [X] T025 Implement the command core (`Command` type, `apply(model, command) → { ok, model, reason?, viewOnly }`, revision counter) in apps/web/src/domain/commands/core.ts
- [X] T026 [P] Write apps/web/tests/unit/domain/validationEngine.test.ts. Rules register by code, and issues are ordered by severity (error first), then `tableId`, then code, then `target.id`. When SF-V090 hits an element, its other rules are skipped. Status reads "Valid" iff there are 0 issues, otherwise "N errors, M warnings" (contracts/validation-rules.md)
- [X] T027 Implement the validation engine (rule registry, `validate(model) → Issue[]` with shape `{ code, severity, targetKind, targetId, tableId, message }`, memoized per revision, `summarize(issues)`) in apps/web/src/domain/validation/engine.ts
- [X] T028 [P] Write apps/web/tests/contract/semantic-fixtures.test.ts. For every `fx/semantic/NAME.json`, the engine's `{code,targetId}` set equals `NAME.expected.json` (order-insensitive). Every `fx/valid/*.json` yields zero issues. It also asserts that every code in contracts/validation-rules.md has ≥ 1 semantic fixture, so it fails until all rule phases are done (Constitution V.4)

### Store, commands, shell

- [X] T029 Implement the Zustand editor store (`model`, `revision`, `savedRevision`, `issues` derived via the engine, `selection { kind, id } | null`, `dispatch(command)`, `isDirty` ignoring view-only commands) in apps/web/src/app/store.ts (FR-070, FR-085, FR-087)
- [X] T030 Implement the command registry (IDs from contracts/ui-commands.md, title, shortcut, `scope: "global" | "canvas"`, `run()`), the shortcut dispatcher (single-character shortcuts fire only when the canvas has focus and `settings.singleKeyShortcuts` is on, never inside inputs), and the session settings in apps/web/src/app/commands.ts, apps/web/src/app/shortcuts.ts, apps/web/src/app/settings.ts (FR-090, FR-092, FR-093)
- [X] T031 Build the application shell: navy header (product name, Save/Open, validation status slot, help button), left Modeling Tools panel, central canvas region, right Properties panel, styled only via token classes. Files: apps/web/src/components/shell/AppShell.tsx, Header.tsx, ModelingTools.tsx, apps/web/src/components/properties/PropertiesPanel.tsx; import `design-tokens/dist/tokens.css` in apps/web/src/index.css (FR-001)
- [X] T032 Implement the canvas base: React Flow with the grid background, nodes/edges **derived** by selectors from the store (never the source of truth), `onlyRenderVisibleElements`, and a single Tab stop with roving tabindex. Files: apps/web/src/components/canvas/SchemaCanvas.tsx and apps/web/src/app/canvasSelectors.ts (R6, ui-commands.md focus model).
  Turn off React Flow's built-in keyboard behaviour, which would otherwise bypass the command layer:
  - `deleteKeyCode={null}`, so Delete cannot remove nodes without the confirmation dialog and domain command (FR-013)
  - `disableKeyboardA11y`, because React Flow's own arrow-key node moving conflicts with arrow = focus navigation (US-6)
  - `nodesFocusable={false}` and `edgesFocusable={false}`, because per-node tab stops break the single-Tab-stop model; focus is managed by T095
  - add a component test asserting that Delete and the arrow keys do not change the model unless they go through the registered commands
- [X] T033 [P] Implement F6/Shift+F6 region cycling (header → Modeling Tools → canvas → Properties → issues list) in apps/web/src/app/regions.ts (`region.next/prev`, US-6)

**Checkpoint**: Foundation ready. The empty editor renders with all four regions, and the contract, fixture, and token tests run.

---

## Phase 3: User Story 1 — Design tables and columns on a canvas (Priority: P1) 🎯 MVP

**Goal**: Create, rename, and delete tables; edit columns; set PK, unique constraints, and indexes. Everything is edited through the canvas and the Properties panel.

**Independent Test**: From an empty model, create three tables with typed columns, a single PK, a composite PK, a unique constraint and a two-column index; rename one table; delete another. The canvas and Properties panel show exactly that structure (spec US-1).

### Phase 2 review follow-ups (do first)

- [X] T033a [US1] Add `maxLength: 200` to `OptionalName` (constraint, index, and FK names) in packages/contracts/canonical-schema/v1/canonical-schema.v1.json, matching table and column names, so an opened file cannot carry unbounded names. Regenerate (`pnpm --filter contracts generate`), add the invalid-structure fixture `constraint-name-too-long-200.json`, and update rule 7 in contracts/canonical-schema-v1.md
- [X] T033b [US1] Make the canvas focus order case-insensitive: sort by `name.toLowerCase()`, then `name`, then `id` in `tablesInFocusOrder` in apps/web/src/app/canvasSelectors.ts, consistent with case-insensitive name rules (contracts/naming.md). Add a unit test with `Order`, `customer`, and `address`, and update the `canvas.focusNext/Prev` row in contracts/ui-commands.md

### Tests for User Story 1 (write first, must fail)

- [X] T034 [P] [US1] Write apps/web/tests/unit/domain/tableCommands.test.ts:
  - `createTable` assigns the default unique name `table_N` and a non-overlapping position snapped to 16 px (FR-010, FR-012)
  - `renameTable` to an existing name in any case is rejected with "name already in use" (FR-011)
  - `deleteTable` removes columns, PK, UQs, indexes, FKs where the table is child or parent, and its layout entry, and returns the list of removed FKs for confirmation (FR-013)
- [X] T035 [P] [US1] Write apps/web/tests/unit/domain/columnCommands.test.ts:
  - add, rename, reorder, edit, and delete columns (FR-020, FR-021)
  - `setIdentity(true)` is rejected on non-integer types, and on integer types clears `default` and sets `nullable=false` (FR-023)
  - `deleteColumn` removes the column from PK/UQ/index lists, drops any that become empty, removes FKs using it on either side, and returns the affected items (Edge Cases, FR-037)
- [X] T036 [P] [US1] Write apps/web/tests/unit/domain/keyCommands.test.ts:
  - `setPrimaryKey` keeps column order and sets `nullable=false` on its columns; at most one PK per table (FR-030, FR-031)
  - add/edit/delete unique constraints (FR-032)
  - add/edit/delete indexes with an ordered column list and a `unique` flag, B-tree only (FR-034, FR-035)
- [X] T037 [P] [US1] Write apps/web/tests/unit/domain/defaults.test.ts for the default grammar in contracts/validation-rules.md:
  - integer `-?[0-9]+`, decimal/exponent, `'…'` with `''` escape, `true`/`false`, `NULL`, `now()`, `current_timestamp`, `gen_random_uuid()` — all case-insensitive and trimmed
  - type compatibility for every form
  - `random()`, `1::int`, `a + b` and unquoted words classify as not allowed
  - the classifier never evaluates input (FR-024, IV.3)
- [X] T038 [P] [US1] Write apps/web/tests/contract/naming-fixtures.test.ts. For every `packages/contracts/fixtures/naming/*.json`, the derived names equal `expected` (contracts/naming.md)
- [X] T039 [P] [US1] Create semantic fixtures with `.expected.json` in fx/semantic/:
  - `v001-duplicate-table-name.json`
  - `v002-empty-name.json`
  - `v003-name-over-63-bytes.json`
  - `v004-reserved-keyword.json`
  - `v004-needs-quoting.json`
  - `v005-explicit-name-collision.json`
  - `v010-duplicate-column.json`
  - `v010-non-ascii-case.json` (uses Unicode default lowercase, per naming.md)
  - `v011-no-columns.json`
  - `v012-no-primary-key.json`
  - `v020-length-on-text.json`
  - `v021-precision-on-integer.json`
  - `v022-scale-over-precision.json`
  - `v030-nullable-pk.json`
  - `v031-identity-on-text.json`
  - `v032-identity-nullable.json`
  - `v033-identity-with-default.json`
  - `v040-disallowed-default.json`
  - `v041-uuid-default-on-integer.json`
  - `v041-null-default-not-null.json`
  - `v050-duplicate-column-in-key.json`
  - `v051-duplicate-index.json`
- [X] T040 [P] [US1] Create naming fixtures in packages/contracts/fixtures/naming/, one per worked example in contracts/naming.md:
  - `pk-basic.json`
  - `uq-composite.json`
  - `idx-composite.json`
  - `fk-basic.json`
  - `collision-with-explicit.json` → `customer_pkey1`
  - `truncation-60a.json` → 58×`a` + `_pkey`
  - `two-unnamed-indexes.json` → `t_a_idx`, `t_a_idx1`
  - `multibyte-truncation.json`
- [X] T041 [P] [US1] Write the e2e spec apps/web/tests/e2e/us1-tables.spec.ts covering US-1 acceptance scenarios 1–7 (with the composite PK, the `numeric(10,2)` column, the identity column, delete with confirmation, and a two-column index with its derived name), plus `expectNoA11yViolations` after each scenario

### Implementation for User Story 1

- [X] T042 [US1] Implement `createTable`, `renameTable`, `deleteTable` (with cascade report) and non-overlapping initial placement in apps/web/src/domain/commands/tableCommands.ts and apps/web/src/domain/layout/placement.ts (FR-010–FR-013)
- [X] T043 [US1] Implement the column commands (`addColumn`, `renameColumn`, `reorderColumn`, `updateColumn`, `setIdentity`, `deleteColumn` with cascade report) in apps/web/src/domain/commands/columnCommands.ts (FR-020–FR-023)
- [X] T044 [US1] Implement `setPrimaryKey`, the unique-constraint commands, and the index commands in apps/web/src/domain/commands/keyCommands.ts (FR-030–FR-036)
- [X] T045 [P] [US1] Implement the default-value classifier `classifyDefault(text, column) → { kind: "ok" } | { kind: "notAllowed" } | { kind: "typeMismatch" }` as a pure tokenizer that never evaluates input, in apps/web/src/domain/defaults.ts (FR-024)
- [X] T046 [US1] Implement derived names exactly per contracts/naming.md in apps/web/src/domain/naming.ts:
  - parts + label
  - 63-byte UTF-8 truncation by whole code point
  - used set seeded with lowercase explicit names
  - processing in ascending full-ID order
  - collision suffixes `n` = 1, 2, …
- [X] T047 [US1] Add the pinned keyword list packages/contracts/naming/postgresql-17-reserved-keywords.json: a sorted, lowercase array of the PostgreSQL 17 Appendix C categories "reserved" and "reserved (can be function or type)". Record the source URL and retrieval date in packages/contracts/naming/README.md (R13)
- [X] T048 [US1] Implement the name, table, and column rules SF-V001–V005 and SF-V010–V012 in apps/web/src/domain/validation/rules/names.ts and apps/web/src/domain/validation/rules/tables.ts:
  - case-insensitive comparison = JS `toLowerCase()`, no locale, no trim
  - V001/V010 reported on all but the lowest ID
  - V004 pattern `^[a-z_][a-z0-9_$]*$` plus the keyword list
- [X] T049 [US1] Implement the column, key, identity, default, and index rules SF-V020–V022, SF-V030–V033, SF-V040–V041, SF-V050–V051 in apps/web/src/domain/validation/rules/columns.ts and apps/web/src/domain/validation/rules/constraints.ts
- [X] T050 [US1] Implement the memoized `TableNode` (name header, column rows with type/PK/NN/identity markers, `role="group"` with accessible name "Table customer, 4 columns, primary key id", focus ring token) in apps/web/src/components/canvas/TableNode.tsx (FR-091)
- [X] T051 [US1] Implement the Properties panel for a selected table (name field with inline duplicate-name error, X/Y fields, column list editor with type select, conditional length / precision+scale inputs, nullable, default, identity toggles, up/down reorder buttons) in apps/web/src/components/properties/TableProperties.tsx and apps/web/src/components/properties/ColumnEditor.tsx (FR-020–FR-024, FR-022)
- [X] T052 [US1] Implement the Keys and Indexes sections (ordered column pickers, derived default names shown as placeholders, unique flag on indexes) in apps/web/src/components/properties/KeysSection.tsx and apps/web/src/components/properties/IndexesSection.tsx (FR-030–FR-036)
- [X] T053 [US1] Implement the delete confirmation dialog, which lists the cascade report (FKs, constraints, and indexes to be removed), traps focus, and returns focus to the invoker, in apps/web/src/components/dialogs/ConfirmDeleteDialog.tsx (FR-013, Edge Cases)
- [X] T054 [US1] Register the commands `table.create` (`T`), `table.rename` (`F2`), `table.delete` (`Delete`), `column.add` (`C`), `column.reorder` (`Alt+↑/↓`), `column.delete`, `pk.set`, `unique.*` and `index.*`, and wire the Modeling Tools "Table" button, in apps/web/src/app/registerModelCommands.ts (contracts/ui-commands.md)

**Checkpoint**: US1 passes its e2e spec and unit tests on its own. MVP demo possible (no persistence yet).

---

## Phase 4: User Story 2 — Create relationships with derived cardinality (Priority: P1)

**Goal**: Foreign keys with ON DELETE/ON UPDATE actions, drawn as edges whose 1:1 / 1:N cardinality and optionality are derived from the constraints. Many-to-many only through junction tables.

**Independent Test**: With `customer(id PK)` and `order(id PK, customer_id)`, create FK `order.customer_id → customer.id` → 1:N. Add a UQ on `order.customer_id` → 1:1. A junction table `order_product` shows two 1:N edges (spec US-2).

### Phase 3 review follow-ups (do first)

- [X] T054a [US1] Replace every `String.prototype.trim()` in apps/web/src/domain (helpers.ts, defaults.ts, validation/rules/names.ts) with a shared `trimAscii()` in apps/web/src/domain/text.ts that strips only space, `\t`, `\n`, `\r`, per the "Trimming" rule in contracts/validation-rules.md (JS `trim()` and Python `strip()` disagree on U+FEFF, U+001C–U+001F, U+0085). Add unit tests, the semantic fixtures `v002-name-only-bom.json` (a name of U+FEFF is not blank, so it gets SF-V004 and not SF-V002) and `v040-default-with-nel.json` (U+0085 + `NULL` gets SF-V040), and an ESLint `no-restricted-properties` rule banning `.trim` in `apps/web/src/domain/**`

### Tests for User Story 2 (write first, must fail)

- [X] T055 [P] [US2] Write apps/web/tests/unit/domain/cardinality.test.ts:
  - `ONE_TO_ONE` iff the child FK column **set** equals the child's PK, a UQ, or a unique index column set (order-insensitive)
  - otherwise `ONE_TO_MANY`
  - parent `OPTIONAL` iff any child column is nullable, otherwise `MANDATORY`
  - re-derived after constraint edits
  - self-reference
  - junction table → two 1:N
  - (FR-051–FR-054, VIII.4)
- [X] T056 [P] [US2] Write apps/web/tests/unit/domain/fkCommands.test.ts:
  - `createForeignKey` is **blocked** with a reason when column counts differ (V060), when parent columns do not form the column set of a PK, UQ, or unique index (V061), or when paired base types differ (V062, `numeric` ≡ `decimal`)
  - pairing follows the user's order
  - the default action is `NO ACTION`
  - edit/delete work
  - renaming a referenced table or column leaves the FK unchanged (FR-040–FR-045)
- [X] T057 [P] [US2] Create semantic fixtures with `.expected.json` in fx/semantic/:
  - `v060-count-mismatch.json`
  - `v061-target-not-key.json`
  - `v062-type-mismatch-after-change.json`
  - `v063-set-null-not-null.json`
  - `v064-set-default-no-default.json`
  - `v090-dangling-reference.json`
  - `v090-column-of-wrong-table.json`
  - `v091-duplicate-id.json`
- [X] T058 [P] [US2] Create valid fixtures in fx/valid/:
  - `composite-fk.json`
  - `self-reference.json`
  - `junction-table.json`
  - `unique-index-fk-target.json`
  - `fk-set-order-differs.json` (parent column order differs from the key's order)
  - `all-fk-actions.json` (all five actions)
  - `all-data-types.json` (all 20 types)
- [X] T059 [P] [US2] Write the e2e spec apps/web/tests/e2e/us2-relationships.spec.ts covering US-2 acceptance scenarios 1–7, using both the relationship form (`R`) and handle-to-handle drag, plus `expectNoA11yViolations`

### Implementation for User Story 2

- [X] T060 [US2] Implement `deriveCardinality(model, fk) → { cardinality: "ONE_TO_ONE" | "ONE_TO_MANY", parentOptionality: "OPTIONAL" | "MANDATORY" }` as a pure function (nothing is stored) in apps/web/src/domain/cardinality.ts (FR-051–FR-053)
- [X] T061 [US2] Implement `createForeignKey` (pre-checks V060/V061/V062 and blocks with a reason), `updateForeignKey`, and `deleteForeignKey` in apps/web/src/domain/commands/fkCommands.ts (FR-040–FR-045)
- [X] T062 [US2] Implement the FK and integrity rules SF-V060–V064 and SF-V090–V091 in apps/web/src/domain/validation/rules/foreignKeys.ts and apps/web/src/domain/validation/rules/integrity.ts (FR-041, FR-046, FR-004, FR-045)
- [X] T063 [US2] Implement `RelationshipEdge`:
  - crow's-foot markers for 1:1 / 1:N
  - optional/mandatory parent end
  - a loop path for self-references
  - offset parallel edges for multiple FKs between the same tables
  - an accessible label "order.customer_id references customer.id, one-to-many, mandatory"
  - in apps/web/src/components/canvas/RelationshipEdge.tsx (FR-050, FR-052, Edge Cases)
- [X] T064 [US2] Implement the Create Relationship form (child columns → parent table → parent key [PK/UQ/unique index] → per-column pairing → ON DELETE/ON UPDATE), showing the blocking reason inline. No N:M option exists; helper text points to junction tables. File: apps/web/src/components/dialogs/CreateRelationshipDialog.tsx (FR-040–FR-043, FR-054)
- [X] T065 [US2] Implement handle-to-handle drag-connect on `TableNode`. It opens the Create Relationship form prefilled, so drag is only a shortcut to the same form. Files: apps/web/src/components/canvas/TableNode.tsx and apps/web/src/components/canvas/SchemaCanvas.tsx (FR-040, VIII.2)
- [X] T066 [US2] Implement the Properties "Relationships" list per table and the FK properties editor (actions, name with derived placeholder, delete) in apps/web/src/components/properties/RelationshipsSection.tsx and apps/web/src/components/properties/ForeignKeyProperties.tsx (FR-043, FR-044)
- [X] T067 [US2] Register `fk.create` (`R`), `fk.edit` and `fk.delete` (`Delete` on the selected edge), and wire the Modeling Tools "Relationship" button, in apps/web/src/app/registerModelCommands.ts

**Checkpoint**: US1 + US2 pass independently; SC-006 cardinality unit tests are green.

---

## Phase 5: User Story 3 — Save and reopen a model without data loss (Priority: P1)

**Goal**: Deterministic canonical JSON save; safe open of untrusted files; unsaved-change guard.

**Independent Test**: Build a model with composite keys, FKs with actions, and arranged positions; save; reload; open → identical. Save again → byte-identical (spec US-3, SC-002).

### Tests for User Story 3 (write first, must fail)

- [X] T068 [P] [US3] Write apps/web/tests/unit/domain/serialize.test.ts against contracts/serialization.md:
  - keys sorted by UTF-16 code unit
  - 2-space indent, `\n` line endings, exactly one trailing `\n`, no BOM, non-ASCII written literally
  - all numbers integers
  - `null` always written
  - tables, FKs, UQs and indexes sorted by ID; columns and key column lists in their defined order
  - layout entries for missing tables dropped
  - derived names not written
  - the serializer **throws** if a table position is not a multiple of 16
  - byte-equality against every `fx/valid/*.json` golden file (FR-082)
- [X] T069 [P] [US3] Write the property-based round-trip test apps/web/tests/unit/domain/roundtrip.test.ts with `fast-check`: `serialize(parse(serialize(m))) === serialize(m)` for random models, including WIP-invalid ones and element IDs (FR-083, SC-002)
- [X] T070 [P] [US3] Write apps/web/tests/unit/domain/safeParse.test.ts as negative security tests:
  - a file > 10 MB is refused before parsing
  - malformed JSON is refused
  - `__proto__`, `constructor` and `prototype` keys are dropped and do not pollute `Object.prototype`
  - every `fx/invalid-structure/*.json` is refused with a clear message
  - `formatVersion: 2` is refused as an unsupported version
  - layout entries for unknown tables are ignored
  - tables without a layout entry are auto-placed without overlap
  - (FR-084, V.6, IV.8)
- [X] T071 [P] [US3] Write apps/web/tests/unit/app/fileService.test.ts with mocked `showSaveFilePicker`/`showOpenFilePicker`:
  - Save reuses the handle; Save As always prompts
  - the fallback uses Blob + `<a download>` and `<input type=file>`
  - the extension is `.schemaforge.json`
  - a failed open leaves the store unchanged
  - `isDirty` clears after save
  - view-only changes never set `isDirty` (FR-080, FR-084, FR-085, FR-087)
- [X] T072 [P] [US3] Write the e2e spec apps/web/tests/e2e/us3-save-open.spec.ts:
  - US-3 acceptance scenarios 1–6 in Chromium (File System Access) and Firefox (fallback)
  - the unsaved-change guard on new/open/close
  - opening a file then pan/zoom then opening another file → no warning (FR-087)
  - a byte comparison of two saves

### Implementation for User Story 3

- [X] T073 [US3] Implement the canonical serializer `serialize(model) → string` (deep key sort, element order rules, assertion on 16 px multiples, `viewport.x/y` integer rounding, dropping orphan layout entries) in apps/web/src/domain/serialization/serialize.ts (FR-081, FR-082)
- [X] T074 [US3] Implement `safeParse(bytes) → { ok: true, model } | { ok: false, message }` in apps/web/src/domain/serialization/parse.ts:
  - 10 MB cap
  - `JSON.parse` with a reviver that drops `__proto__`, `constructor`, `prototype`
  - the generated standalone validator
  - the `formatVersion` check
  - layout reconciliation via placement.ts
  - (FR-083, FR-084, R8)
- [X] T075 [US3] Implement the `FileService` interface with `FsAccessFileService` and `FallbackFileService` and runtime feature detection, in apps/web/src/app/fileService/fileService.ts, apps/web/src/app/fileService/fsAccess.ts, apps/web/src/app/fileService/fallback.ts (FR-080, R8)
- [X] T076 [US3] Implement the unsaved-change guard for `model.new`, `model.open` and page close (`beforeunload`), driven by `revision` vs `savedRevision` and ignoring view-only commands, in apps/web/src/app/unsavedGuard.ts and apps/web/src/components/dialogs/UnsavedChangesDialog.tsx (FR-085, FR-087)
- [X] T077 [US3] After `load()` (open or new), apply the loaded `layout.viewport` to React Flow through its instance (`setViewport`), because `defaultViewport` in SchemaCanvas is read only on mount (Phase 2 review). Register `model.new` (`Ctrl/Cmd+Alt+N`), `model.open` (`Ctrl/Cmd+O`), `model.save` (`Ctrl/Cmd+S`) and `model.saveAs` (`Ctrl/Cmd+Shift+S`), wire the header Save/Open buttons and menu, and show open errors in an alert dialog, in apps/web/src/app/registerFileCommands.ts and apps/web/src/components/shell/Header.tsx (FR-002, FR-080, FR-084)

**Checkpoint**: All P1 stories pass independently. SC-002 round-trip holds across all fixtures.

---

### Phase 5 review follow-ups

- [X] T077a [US3] Refuse files that contain strings with unpaired surrogates (rule 11 in contracts/canonical-schema-v1.md). In `safeParse`, after `JSON.parse` and before structural validation, walk all string values and object keys with `String.prototype.isWellFormed()` and fail with "The file contains invalid Unicode text." Add the fixture packages/contracts/fixtures/canonical-schema/v1/refused/lone-surrogate.json (otherwise valid; a table name containing the escape `\ud800`), extend packages/contracts/tests/fixtures.contract.test.ts so `refused/` files pass the JSON Schema (proving the check is reader-level), and add a safeParse unit test that every `refused/` fixture is refused. Also make the name and default inputs reject unpaired surrogates (FR-084, IV.8)

---

## Phase 6: User Story 4 — Live validation with click-to-focus (Priority: P2)

**Goal**: A status badge and an issues list that update after every change. Activating an issue focuses the affected element.

**Independent Test**: A table without a PK plus a column with an empty name → 1 warning and 1 error. Activating the error centers the table and selects the column. Fixing it removes the issue (spec US-4).

### Tests for User Story 4 (write first, must fail)

- [X] T078 [P] [US4] Write apps/web/tests/component/IssuesPanel.test.tsx:
  - the badge reads "Valid" or "N errors, M warnings"
  - issues are listed in engine order, with severity icon + text (not color alone)
  - `Enter`/click calls `focusIssue`
  - the polite live region announces counts only, debounced (FR-070, FR-071, FR-091)
- [X] T079 [P] [US4] Write apps/web/tests/unit/app/focusIssue.test.ts. `focusIssue(issue)` sets the selection to the target (table, column, constraint, index or FK), requests the viewport to center `tableId`, and opens the matching Properties section (FR-071, SC-008)
- [X] T080 [P] [US4] Write the e2e spec apps/web/tests/e2e/us4-validation.spec.ts covering US-4 acceptance scenarios 1–4, including an issue on a table panned off screen and activation by keyboard, plus `expectNoA11yViolations`

### Implementation for User Story 4

- [X] T081 [US4] Implement `focusIssue` (selection + viewport centering via the React Flow instance + Properties section routing) in apps/web/src/app/focusIssue.ts (FR-071)
- [X] T082 [US4] Implement the header `ValidationStatus` badge and the `IssuesPanel` list (severity icon + label, message, target path such as `order.customer_id`, the live region) in apps/web/src/components/validation/ValidationStatus.tsx and apps/web/src/components/validation/IssuesPanel.tsx (FR-070, FR-073)
- [X] T083 [US4] Highlight the affected element on canvas and in Properties when the selection comes from an issue (token `error`/`warning` outline + icon) in apps/web/src/components/canvas/TableNode.tsx and apps/web/src/components/properties/PropertiesPanel.tsx (US-4 #3)
- [X] T084 [US4] Register `validation.openPanel` (`Ctrl/Cmd+Shift+M`) and `validation.focusIssue` (`Enter` on an issue) in apps/web/src/app/registerViewCommands.ts

**Checkpoint**: US4 works on top of any model (including opened files).

---

## Phase 7: User Story 5 — Navigate and arrange the canvas (Priority: P2)

**Goal**: Pan, zoom, fit, drag, and auto-layout, changing layout only.

**Independent Test**: With 20 tables: pan, zoom, drag, auto-layout → no overlaps. Saves before and after moving differ only in `layout` (spec US-5).

### Tests for User Story 5 (write first, must fail)

- [X] T085 [P] [US5] Write apps/web/tests/unit/domain/layoutCommands.test.ts:
  - `moveTable` snaps to 16 px **when the move ends**
  - `autoLayout` replaces positions atomically, snapped
  - `setViewport` clamps `zoomPercent` to 10–400 integers and is view-only (not dirty)
  - the schema object is referentially unchanged by every layout command
  - (FR-061–FR-063, FR-087)
- [X] T086 [P] [US5] Write apps/web/tests/unit/app/layoutClient.test.ts with a stubbed worker. Results map to snapped positions with zero overlapping bounding boxes; an empty model or a single table is a no-op (Edge Cases, FR-062)
- [X] T087 [P] [US5] Write the e2e spec apps/web/tests/e2e/us5-canvas.spec.ts covering US-5 acceptance scenarios 1–5, including saving before and after a drag and diffing so that only `layout` changes, plus `expectNoA11yViolations`

### Implementation for User Story 5

- [X] T088 [US5] Implement `moveTable`, `autoLayoutApply` and `setViewport` (`viewOnly: true`) in apps/web/src/domain/commands/layoutCommands.ts (FR-061, FR-063, FR-087)
- [X] T089 [US5] Implement the elk layout worker (`layered` algorithm, direction RIGHT, node sizes from measured React Flow dimensions, spacing ≥ 48 px) in apps/web/src/workers/layout.worker.ts, and the promise-based client with grid snapping in apps/web/src/app/layoutClient.ts (R7, SC-005)
- [X] T090 [US5] Wire drag (commit the snapped position on drag stop only), pan/zoom syncing to `setViewport` on `onMoveEnd` only (not every frame; rounding x/y and zoom to the integer `zoomPercent`), zoom/fit controls, and a minimap in apps/web/src/components/canvas/SchemaCanvas.tsx and apps/web/src/components/canvas/CanvasControls.tsx (FR-060, FR-061)
- [X] T091 [US5] Register `layout.auto` (`Shift+L`), `canvas.zoomIn/Out/Reset` (`+`/`-`/`0`, canvas scope), `canvas.fitView` (`Shift+1`) and `canvas.pan` (`Ctrl/Cmd+Arrow`), and wire the Modeling Tools "Auto-layout" button, in apps/web/src/app/registerViewCommands.ts

**Checkpoint**: US5 works independently; layout and schema separation verified by e2e.

---

### Phase 7 review follow-ups

- [X] T091a [US5] Make auto-layout failures visible and safe, in apps/web/src/app/layoutClient.ts and apps/web/src/app/registerViewCommands.ts:
  - Set `worker.onerror` (and `onmessageerror`) to reject every pending request, terminate the worker, and reset it so the next request creates a fresh one. Today a worker that fails to load or crashes leaves the promise pending forever.
  - Add a timeout (10 s, configurable for tests) that rejects the request and terminates the worker.
  - Discard a result when the model changed while layout was running (compare the store's model or revision before dispatching `autoLayoutApply`), so tables added meanwhile cannot be overlapped by stale positions.
  - Replace `console.error` with the existing MessageDialog ("Auto-layout could not finish. Your diagram was not changed."), per Definition of Done X.5 (actionable errors).
  - Add unit tests with a stubbed worker for crash, timeout, and stale result, each confirming the model is unchanged.

---

## Phase 8: User Story 6 — Full keyboard operation (Priority: P2)

**Goal**: Every essential action works without a pointer and without drag (FR-090, WCAG 2.2 AA).

**Independent Test**: Keyboard only, from an empty model: two tables with columns and keys, an FK, move a table, focus a validation issue, save (spec US-6).

### Tests for User Story 6 (write first, must fail)

- [X] T092 [P] [US6] Write apps/web/tests/unit/app/shortcuts.test.ts:
  - single-character shortcuts (`T`, `C`, `R`, `+`, `-`, `0`, `?`) fire only when the canvas has focus and the setting is on
  - typing `T` in an input inserts text
  - modifier shortcuts and the palette always work
  - turning off `settings.singleKeyShortcuts` disables single-character shortcuts only
  - (FR-093, WCAG 2.1.4)
- [X] T093 [P] [US6] Write apps/web/tests/component/canvasKeyboard.test.tsx:
  - the canvas is one Tab stop (focused table `tabindex=0`, others `-1`)
  - `→`/`↓` next, `←`/`↑` previous, `Home`/`End` move focus in stable order (name, then ID)
  - `Shift+Arrow` moves by one 16 px step and `Ctrl/Cmd+Shift+Arrow` by 4 steps
  - one `Tab` leaves the canvas
  - the focused table scrolls into view (WCAG 2.4.11)
- [X] T094 [P] [US6] Write the keyboard-only e2e spec apps/web/tests/e2e/us6-keyboard.spec.ts (no `page.mouse`, no `click`). It covers US-6 acceptance scenarios 1–4 and quickstart scenario 6, then runs `expectNoA11yViolations`

### Implementation for User Story 6

- [X] T095 [US6] Implement canvas keyboard navigation and movement (roving tabindex, arrows/Home/End focus, `Shift+Arrow` and `Ctrl/Cmd+Shift+Arrow` dispatching `moveTable`, scroll-into-view) in apps/web/src/app/canvasKeyboard.ts and apps/web/src/components/canvas/SchemaCanvas.tsx (FR-061, FR-090)
- [X] T096 [US6] Implement the command palette (`Ctrl/Cmd+K`) listing every registered command plus a "Go to table" list, in apps/web/src/components/CommandPalette.tsx (FR-090, ui-commands.md)
- [X] T097 [US6] Implement the shortcuts dialog (`?` and the header help button) generated from the command registry, with the `settings.singleKeyShortcuts` toggle, and set `aria-keyshortcuts` on controls, in apps/web/src/components/dialogs/ShortcutsDialog.tsx (FR-092, FR-093)
- [X] T098 [US6] Audit and fix keyboard paths for every essential action listed in FR-090. Each must have a visible control or palette entry, and drag must stay optional (FR-090, VIII.2). Files: apps/web/src/app/registerModelCommands.ts, registerViewCommands.ts, registerFileCommands.ts

**Checkpoint**: All six stories pass independently; SC-007 keyboard coverage is demonstrable.

---

### Phase 8 review follow-ups (failing e2e + CSP violation)

- [X] T098a [US6] Fix the failing Firefox e2e test in apps/web/tests/e2e/us6-keyboard.spec.ts. **Root cause** (from the Playwright trace): the test's init script fakes only `showSaveFilePicker`, but `supportsFileSystemAccess()` requires `showOpenFilePicker` as well. Chromium has a native `showOpenFilePicker`, so detection passes there; Firefox has neither, so the app correctly falls back to download and `__sf.files` stays empty. Fix: move the complete File System Access fake (both pickers) into a shared helper apps/web/tests/e2e/support/fsAccessFake.ts and use it in us3 and us6. In us6, also assert the header shows "Unsaved changes" **before** pressing Mod+S (so the "not unsaved" check cannot pass vacuously), and wait for the file with `expect.poll` instead of reading it once
- [X] T098b [US6] Remove the CSP violation that dialogs cause. The trace shows Firefox blocking an inline `<style>` element (`style-src-elem`) when the Create Relationship dialog opens. The likely source is Radix Dialog's scroll lock (`react-remove-scroll-bar` via `react-style-singleton` injecting a `<style>` tag). Steps:
  1. Extend apps/web/tests/e2e/csp.spec.ts to open **every** dialog and overlay (create relationship, delete confirmation, unsaved changes, message, shortcuts, command palette, dropdown menu, select, tooltip) in both browsers and fail on any `securitypolicyviolation`. Today it only checks the empty page, which is why this was missed
  2. Confirm the source, then fix it **without** adding `'unsafe-inline'` to `style-src`. Acceptable options, in order of preference: avoid the injected style (e.g. disable the dialog scroll lock where the app shell never scrolls, or provide those styles statically in CSS); or a `sha256-` hash if the injected text is constant. Record the choice in an ADR if it changes the CSP
  3. Keep `expectNoA11yViolations` passing in all dialog scenarios

---

## Phase 9: Polish & Cross-Cutting Concerns

**Purpose**: Performance evidence, accessibility audit, documentation, and Definition of Done.

- [X] T099 [P] Write the deterministic generator for the performance fixture (100 tables / 1,000 columns, about 150 FKs, fixed seed) in packages/contracts/scripts/generate-perf-fixture.ts, and commit the output as packages/contracts/fixtures/canonical-schema/v1/perf/large-100t-1000c.json (SC-003–SC-005)
- [X] T100 Write the Playwright perf suite apps/web/tests/perf/perf.spec.ts. It uses `performance.mark`/`measure` to record open-to-rendered time (SC-004 ≤ 3 s), auto-layout duration and overlap count (SC-005 ≤ 2 s, 0 overlaps), pan/zoom/drag/select latency (SC-003 ≤ 100 ms) and column-edit → canvas + validation time (SC-003 ≤ 500 ms). It writes apps/web/test-results/perf.json and fails when targets are missed (Constitution V.8). In CI the perf job runs as **report-only** (it uploads perf.json and annotates misses but does not block merge), because shared CI runners are too noisy for 100 ms budgets. The SC-003–SC-005 pass/fail evidence comes from a run on the reference laptop recorded in T105. Perf is not one of the merge gates listed in Constitution V.7
- [X] T101 Profile against perf.json and optimize only where targets are missed (memoized selectors in apps/web/src/app/canvasSelectors.ts, `React.memo` boundaries in apps/web/src/components/canvas/TableNode.tsx, validation memoization in apps/web/src/domain/validation/engine.ts)
- [X] T102 [P] Write the cross-cutting accessibility spec apps/web/tests/e2e/a11y.spec.ts. It runs an axe scan of the empty editor, the populated editor, every dialog and the issues panel, plus focus visibility, non-color severity cues and focus return after dialogs (FR-091, SC-007)
- [X] T103 [P] Write apps/web/README.md: purpose, commands (`dev`, `test`, `e2e`, `perf`, `build`), "no environment variables required", the supported browsers and fallback behavior, and the known limitation of no undo/redo (Constitution VII.4)
- [X] T104 [P] Write packages/contracts/README.md (how to change the schema, regenerate, add fixtures, the parity obligation for feature 003, versioning rules) and packages/design-tokens/README.md (allowed color pairs table from R10)
- [X] T105 Run quickstart.md end to end (automated table + manual scenarios 1–7) and record the results in specs/001-visual-schema-editor/checklists/quickstart-run.md
- [X] T106 Add the tracked Definition-of-Done item "Compose verification pending" (Article X temporary amendment) to specs/001-visual-schema-editor/checklists/definition-of-done.md, with DoD items X.1–X.7 and evidence links (coverage, contract results, Playwright report, perf.json)

---

### Phase 9 review follow-up (intermittent Firefox hang)

- [X] T106a [US4] Find and fix the intermittent hang in apps/web/tests/e2e/us4-validation.spec.ts scenario 2 in Firefox. It failed 1 of 5 runs with `--repeat-each=5` even when run alone, so it is not suite load. **Trace facts**: every test step finishes within about 6 s (the default `random()` is entered, then the badge reads "1 error, 0 warnings"). Then `window.axe.runPartial(...)` in `expectNoA11yViolations` never returns, and the test times out at 30 s. In passing runs axe finishes in about 1 s. Do **not** just raise the timeout. Steps:
  1. Reproduce with `--project=firefox --repeat-each=20` and record the failure rate.
  2. Determine whether the page's main thread is blocked: before axe, run a short `page.evaluate(() => Date.now())` with a 2 s timeout, and look for a render or effect loop (e.g. focus/selection/highlight effects re-triggering each other after a field commit with an error, or the debounced live region).
  3. Fix the root cause in the app, or, if it is an axe-core/Firefox defect, isolate it with a minimal reproduction, document it, and work around it narrowly in the helper.
  4. Acceptance: 20/20 Firefox repeats pass, and the full e2e suite passes.
  - **Root cause (2026-11-06)**: not the app. During the hang the page stayed responsive (`Date.now()` answered at once), with no render or focus loop (mutations and focus changes flat), and `axe.runPartial` finished all 64 rules in 0.8–0.9 s inside the page. The stall is in Playwright's Firefox: `AxeBuilder.analyze()` opens a blank page for `axe.finishRun` (`context.newPage()`) and closes it. Under load, that step intermittently stalls and freezes the whole automation connection, so even `page.evaluate` on the original page stops answering. Measured with each AxeBuilder step timed (Firefox, 8 workers): 10 of 48 runs stalled > 25 s (9 at `newPage`, 1 at `close`), `newPage` p90 18.5 s; Chromium under the same load: 0 of 48, `newPage` max 1.4 s. **Minimal reproduction**: in Playwright Firefox on Windows with 8 workers, repeatedly call `context.newPage()` then `close()` beside a page that has just returned a large (~376 KB) `evaluate` result; no axe or app code is needed. **Fix**: `expectNoA11yViolations` (apps/web/tests/e2e/support/a11y.ts) uses `setLegacyMode(true)` in Firefox only: `axe.run` in the page, with no second page. It passed 48 of 48 under the same load, with the same results; the editor has no iframes, so coverage is unchanged. **Verification**: us4 scenario 2 passed 20/20 in Firefox; the us4 file with `--repeat-each=5` passed 25/25; the full e2e suite passed 110/110. Stress check (Firefox, 8 workers, 48 runs): before the fix 15 failed, 9 of them in the axe helper; after the fix 9 failed, none of them axe hangs. The rest are the same Firefox stall in Playwright's own per-test `browserContext.close` (including a Firefox protocol error, `_maybeDontRestoreTabs`, in `Browser.removeBrowserContext`). They appear only at twice the default worker count and are outside the helper's control.

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies. T001 first (ADR), T002 before T003–T012.
- **Foundational (Phase 2)**: depends on Setup. T013 → T014 → T015/T023. T021–T027 domain core
  before T029 store → T030–T033.
- **User stories (Phase 3–8)**: all depend on Phase 2.
- **Polish (Phase 9)**: T099–T101 need US1–US5; T102 needs all stories; T105–T106 last.

### User Story Dependencies

| Story | Depends on | Why |
|---|---|---|
| US1 (P1) | Foundational | — |
| US2 (P1) | US1 domain commands (T042–T044) | FKs need tables, columns, and keys to reference |
| US3 (P1) | Foundational; uses whatever model exists | Serializer/parse are independent; e2e builds its model through US1 UI |
| US4 (P2) | Foundational + any rules (US1/US2) | Panel works with any issue set |
| US5 (P2) | Foundational | Layout commands are independent of schema stories |
| US6 (P2) | Commands registered by US1–US5 | Audits and completes their keyboard paths |

T028 (all codes have fixtures) turns green only after T039 + T057.

### Within Each Story

Tests (fail) → domain functions → validation rules → components → command registration →
e2e green.

### Parallel Opportunities

- Setup: T003, T004, T005, T009, T010, T012 together after T002.
- Foundational: T015–T018, T020, T022, T024, T026, T028 together once T013/T014 exist.
- US1: tests T034–T041 together. T045 can run alongside T042–T044.
- US2 / US3 / US5 domain work can proceed in parallel after US1's domain commands (different files).
- Polish: T099, T102, T103, T104 together.

---

## Parallel Example: User Story 1

```bash
# All US1 tests together (write first, must fail):
Task: "T034 tableCommands.test.ts"   Task: "T035 columnCommands.test.ts"
Task: "T036 keyCommands.test.ts"     Task: "T037 defaults.test.ts"
Task: "T038 naming-fixtures.test.ts" Task: "T039 semantic fixtures V001–V051"
Task: "T040 naming fixtures"         Task: "T041 us1-tables.spec.ts"

# Independent implementation files:
Task: "T045 defaults.ts"   alongside   Task: "T042 tableCommands.ts"
```

## Parallel Example: User Story 2

```bash
Task: "T055 cardinality.test.ts"  Task: "T056 fkCommands.test.ts"
Task: "T057 FK/integrity semantic fixtures"  Task: "T058 valid FK fixtures"
Task: "T059 us2-relationships.spec.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1)

1. Phase 1 Setup → Phase 2 Foundational.
2. Phase 3 (US1) → **stop and validate**: run `us1-tables.spec.ts` and the unit tests.
3. Demo table and column design (no persistence yet).

### Incremental Delivery

1. + US2 → relationships with derived cardinality (core value).
2. + US3 → save/open: first **usable** release (P1 complete).
3. + US4, US5, US6 (P2) → validation UX, layout, full keyboard.
4. Polish → perf evidence, a11y audit, docs, DoD.

### Notes

- Every PR cites its task and requirement IDs (Constitution I.2) and links evidence (V.8).
- Commit after each task or logical group using Conventional Commits (VI.4).
- `/speckit-analyze` MUST pass before `/speckit-implement` (I.3).
