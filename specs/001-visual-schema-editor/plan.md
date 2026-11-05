# Implementation Plan: Visual Database Modeling Editor (MVP 1)

**Branch**: `001-visual-schema-editor` | **Date**: 2026-11-05 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-visual-schema-editor/spec.md`

## Summary

A browser-only visual editor in `apps/web` for designing PostgreSQL schemas on a canvas: tables,
typed columns, primary keys, unique constraints, B-tree indexes, and foreign keys whose 1:1 / 1:N
cardinality is derived from constraints. The model is defined once as the `canonical-schema.v1`
JSON Schema in `packages/contracts`, with shared valid/invalid/semantic fixtures that the future
Python schema engine (feature 003) must also pass. TypeScript model types and the file validator
are **generated** from that schema. A pure TypeScript domain layer (no React) holds model
commands, live semantic validation, cardinality derivation, and deterministic serialization; a
React 19 + React Flow UI with Zustand state renders it. Files are saved/opened through the File
System Access API with a download/upload fallback. No backend, no Docker.

## Technical Context

**Language/Version**: TypeScript 5.x (`strict`), Node.js 24 LTS for tooling; ES2022 browser target

**Primary Dependencies**: React 19, Vite, `@xyflow/react` (React Flow 12), Tailwind CSS v4,
shadcn/ui (Radix primitives), Zustand, elkjs (in a Web Worker), Ajv (standalone precompiled
validator), `json-schema-to-typescript` (type generation), `ulid` (monotonic IDs)

**Storage**: Local files only (canonical JSON). No server storage, no browser persistence in MVP 1

**Testing**: Vitest + Testing Library (unit/component), Playwright + `@axe-core/playwright`
(e2e + accessibility), contract fixture tests (Ajv + semantic expectations), Playwright
performance suite on a 100-table / 1,000-column fixture

**Target Platform**: Current desktop Chromium (Chrome, Edge) with full File System Access API;
current Firefox and Safari via download/upload fallback

**Project Type**: Web application (frontend-only SPA) in a pnpm-workspaces monorepo

**Performance Goals**: SC-003 (pan/zoom/drag/select feedback ≤ 100 ms; edit → canvas + validation
≤ 500 ms), SC-004 (open 100/1,000 fixture ≤ 3 s), SC-005 (auto-layout 100 tables ≤ 2 s, 0 overlaps)

**Constraints**: Deterministic byte-identical serialization (FR-082); no evaluation of default
expressions and no SQL execution (Constitution IV.3); strict CSP compatible (no `eval`, hence
precompiled Ajv); WCAG 2.2 AA; no hard-coded colors outside `packages/design-tokens`; opened files
treated as untrusted input (size cap 10 MB, schema-validated before use)

**Scale/Scope**: One user, one model at a time, up to 100 tables / 1,000 columns (performance
target, not a hard limit); ~6 user stories, 3 workspace packages

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Article | Gate | Status (pre-research) | How this plan complies |
|---|---|---|---|
| I.1 | spec, plan, tasks before code | PASS | spec.md done; this plan; tasks via `/speckit-tasks` before any code |
| I.2 | Requirement IDs traced | PASS | Tasks, PRs, tests MUST cite FR-/SC-/US- IDs; spec has PRD traceability table |
| I.3 | `/speckit-analyze` before implement | PENDING | Run after `/speckit-tasks` |
| I.4 | Deviations → ADR | PASS | ADR-0001 (frontend stack, canonical model, and the decision to run semantic validation in TypeScript now with Python parity in 003 enforced by shared fixtures) written in `docs/adr/` as first task |
| II.1–3 | Ownership; no cross-imports | PASS | `apps/web` imports only `packages/contracts` (+ generated code) and `packages/design-tokens`; `CODEOWNERS` added |
| II.4 | Gateway has no business logic | N/A | No gateway in this feature |
| III.1 | Versioned REST APIs | N/A | No REST API; file format versioned via `formatVersion: 1` and `$id …/v1` |
| III.2–3 | Contracts in `packages/contracts`; canonical model is source of truth | PASS | `canonical-schema.v1.json` is authoritative; no other model definition exists |
| III.4 | Clients generated, CI fails on drift | PASS | TS types + Ajv standalone validator generated from the schema; `contracts:check` fails CI on drift |
| III.5–6 | Event fields; error envelope | N/A | No events or HTTP errors in this feature |
| IV.3 | No untrusted SQL execution | PASS | No SQL generated or executed; defaults stored as text and classified, never evaluated |
| IV.4–6 | Sandbox rules | N/A | No sandbox in this feature |
| IV.7 | No secrets committed | PASS | No secrets needed; `.env.example` documents none-required |
| IV.8 | ASVS L2; deps scanned in CI | PASS | Untrusted-file handling (size cap, schema validation, no prototype pollution); `pnpm audit` + OSV scan in CI; strict CSP |
| V.1 | Domain logic test-first | PASS | Validation, cardinality, commands, serializer written red-green in Vitest |
| V.2 | 80 % line coverage domain/app | PASS | Vitest coverage threshold 80 % on `src/domain/**` and `src/app/**` |
| V.3 | DDL golden + deterministic | N/A / PASS | No DDL here; the same discipline applies to serialization golden files (FR-082) |
| V.4 | Contract tests | PASS | Every fixture asserted against the schema (structure) and expected issue codes (semantics) |
| V.5 | E2E per user journey | PASS | One Playwright spec per US-1…US-6 |
| V.6 | Negative security tests | PASS | Malformed/oversized/prototype-pollution files; disallowed defaults |
| V.7–8 | CI gates; evidence | PASS | CI runs format, lint, typecheck, unit, contract, e2e, axe, audit; perf results stored as CI artifact |
| VI.1, 4, 5 | TS strict, ESLint+Prettier, Conventional Commits, docs | PASS | Root ESLint/Prettier config; TSDoc on exported domain functions |
| VII.1–3 | Health endpoints, JSON logs, OTel | N/A | Applies to services; `apps/web` is a static SPA with no server process. Revisit when a server is introduced |
| VII.4 | README documents env vars/commands | PASS | `apps/web/README.md` |
| VIII.1–2 | WCAG 2.2 AA; non-drag alternatives | PASS | axe in e2e; keyboard commands + forms for every essential action (FR-090); canvas is one Tab stop; single-key shortcuts focus-scoped and switchable (FR-093, WCAG 2.1.4) |
| VIII.3 | Design tokens; no hard-coded colors | PASS | `packages/design-tokens` → CSS variables + Tailwind `@theme`; ESLint rule bans color literals and arbitrary color classes in `apps/web/src` |
| VIII.4 | Cardinality never contradicts constraints | PASS | Cardinality is a pure derived function; no stored or user-set value exists |
| IX.1 | No new infra without ADR | PASS | No infrastructure components; only libraries |
| X.7 | Runs in Docker Compose | AMENDED | Temporary amendment applies: verified natively; tracked "Compose verification pending" item |

**Result**: PASS — no unjustified violations. Complexity Tracking not required.

## Project Structure

### Documentation (this feature)

```text
specs/001-visual-schema-editor/
├── plan.md              # This file
├── research.md          # Phase 0 decisions
├── data-model.md        # Phase 1 entity + rule catalog
├── quickstart.md        # Phase 1 validation guide
├── contracts/
│   ├── canonical-schema-v1.md   # File format contract (normative summary of the JSON Schema)
│   ├── serialization.md         # Canonical byte-level serialization rules
│   ├── validation-rules.md      # Semantic rule catalog with stable issue codes
│   ├── naming.md                # Derived constraint/index names + keyword list (shared with 003)
│   └── ui-commands.md           # Keyboard/command contract for essential actions
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
package.json                    # pnpm workspace root scripts (lint, test, contracts:check, …)
pnpm-workspace.yaml             # apps/*, packages/*
tsconfig.base.json
eslint.config.js / .prettierrc
CODEOWNERS
docs/adr/0001-frontend-stack-and-canonical-model.md
.github/workflows/ci.yml

packages/contracts/
├── canonical-schema/v1/canonical-schema.v1.json        # JSON Schema 2020-12 (authoritative)
├── fixtures/canonical-schema/v1/
│   ├── valid/*.json                                    # structurally + semantically valid
│   ├── invalid-structure/*.json                        # must be rejected by schema validation
│   ├── semantic/*.json + *.expected.json               # valid structure, expected issue codes
│   └── perf/large-100t-1000c.json                      # performance fixture
├── fixtures/naming/*.json                              # expected derived constraint/index names
├── naming/postgresql-17-reserved-keywords.json         # pinned keyword list (V004)
├── generated/ts/                                       # generated: types + standalone validator
├── scripts/generate.ts                                 # codegen (json-schema-to-typescript, Ajv standalone)
└── tests/fixtures.contract.test.ts

packages/design-tokens/
├── tokens.json                                         # source of truth
├── scripts/build.ts                                    # → dist/tokens.css (CSS vars + Tailwind @theme)
└── tests/contrast.test.ts                              # WCAG contrast assertions for allowed pairs

apps/web/
├── index.html / vite.config.ts / README.md
├── src/
│   ├── domain/            # pure TS, no React: model ops, ids, cardinality, validation, serializer, defaults parser
│   ├── app/               # Zustand store, command layer, selection/focus, file service, layout worker client
│   ├── workers/           # elk layout worker
│   ├── components/        # shell (Header, ModelingTools, PropertiesPanel, ValidationPanel), canvas nodes/edges, dialogs
│   └── main.tsx
└── tests/
    ├── unit/              # Vitest (domain + app)
    ├── component/         # Vitest + Testing Library
    ├── e2e/               # Playwright, one spec per user story + a11y
    └── perf/              # Playwright performance suite
```

**Structure Decision**: pnpm monorepo with one app (`apps/web`) and two shared packages
(`packages/contracts`, `packages/design-tokens`), matching Constitution II.3 and III.2. Domain
logic lives inside `apps/web/src/domain` (not a shared package), because the constitution allows
only contracts and generated code to be shared; the Python engine shares the **fixtures**, not code.

## Complexity Tracking

No violations requiring justification.

## Plan Review Amendments (2026-11-05)

Applied after architecture review; spec updated accordingly (Clarifications › Plan review).

1. Unique indexes count as FK targets and for 1:1 cardinality; FK target match is by column set
   (spec FR-040/041/051, V061, R14).
2. Default-name algorithm and reserved-keyword list moved into contracts with fixtures
   (`contracts/naming.md`, R13).
3. `viewport.zoom` (float) replaced by integer `zoomPercent`; v1 files contain integers only.
4. Table positions snapped when a move ends, not at save; serializer asserts instead of rounding.
5. Single-key shortcuts focus-scoped and switchable; canvas is a single Tab stop with arrow-key
   navigation and F6 region cycling (FR-093, US-6).
6. View-only changes do not mark the model dirty (FR-087).
7. pnpm installed per user via npm, not `corepack enable` (R12).

## Post-Design Constitution Re-check

Re-evaluated after Phase 1 (research.md, data-model.md, contracts/): still **PASS**. Design
additions that reinforce gates: issue codes are part of the contract (III.2, V.4); the default-value
grammar classifies text without evaluating it (IV.3); contrast-tested token pairs (VIII.1, VIII.3);
serialization golden files (V.3 discipline). Open item: I.3 `/speckit-analyze` after tasks.
