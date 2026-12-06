# Implementation Plan: UI tweaks bundle

**Branch**: `009-ui-tweaks` | **Date**: 2026-12-07 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/009-ui-tweaks/spec.md`

## Summary

Five small changes to the editor, plus one shared validation-rule change:

1. **SF-V004** stops warning on letter case alone. The editor (`apps/web`) and the schema engine
   (`services/schema-engine`) both get a case-insensitive "plain name" check for the warning. The
   quoting rule used for generated SQL stays as it is, so mixed-case names are still quoted
   (research R1). Fixture `v004-needs-quoting` changes, and a new fixture `v004-mixed-case` covers
   the new cases.
2. **Canvas tooltips**: one canvas tooltip shows details for a table, column or relationship. It
   opens after 500 ms of hover or straight away on focus, and closes on Esc, blur or pointer leave
   (R2, [contracts/ui.md](contracts/ui.md)).
3. **Minimap**: 120 × 90 px instead of React Flow's default 200 × 150 (R3).
4. **Collapsible panels**: a toggle button on each side panel. The collapsed state is stored in
   the per-user preferences, and a focus move into a collapsed panel expands it first (R4).
5. **"Project" → "Schema"** in user-facing strings only (R5).

## Technical Context

**Language/Version**: TypeScript 5 (strict), React 19; Python 3.13 (schema engine)

**Primary Dependencies**: @xyflow/react 12, zustand 5, Tailwind 4, radix-ui; Pydantic v2

**Storage**: browser local storage via the existing `userStorage` preferences (no server change)

**Testing**: Vitest + Testing Library (web), pytest (engine), Playwright (e2e)

**Target Platform**: evergreen browsers (Chromium, Firefox); engine in Linux container

**Project Type**: web application (SPA editor + Python service)

**Performance Goals**: tooltip opens within one frame after its delay; no extra re-renders of
every node on hover (the tooltip state lives in a separate store slice)

**Constraints**: strict CSP (no inline `<style>`; style props via CSSOM are allowed, as React Flow
already uses them); WCAG 2.2 AA incl. SC 1.4.13; single canvas Tab stop

**Scale/Scope**: about 15 web source files, 3 engine files, 2 fixtures, tests

## Constitution Check

| Article | Check | Status |
| --- | --- | --- |
| I Spec-driven | spec, plan and tasks before code; requirement IDs referenced; this changes the feature 001 SF-V004 contract, so an ADR is needed (ADR-0015) | Pass (ADR proposed, needs owner approval) |
| II Boundaries | the editor and the engine each change their own rule copy; they share only `packages/contracts` fixtures | Pass |
| III Contracts | canonical schema format unchanged; fixture expectations are updated in `packages/contracts`, and both sides' contract tests run against them | Pass |
| IV Security | no new inputs or endpoints; tooltip text rendered as React text (no HTML injection) | Pass |
| V Testing | rule change test-first (unit + fixture), component tests for tooltip/panels, e2e for user journeys | Pass |
| VI Coding | strict TS, Ruff/mypy, Conventional Commits | Pass |
| VII Observability | no service behavior change beyond rule output | N/A |
| VIII UX/a11y | tooltips keyboard-reachable and dismissible; toggles have names and `aria-expanded`; tokens only; cardinality text from the existing derived summary (VIII.4) | Pass |
| IX Simplicity | no new dependency or infrastructure | Pass |
| X Done | tests, docs (naming README, 001 validation-rules note); Compose run not in the requested checks, so it is recorded as not verified | Partial (recorded) |

Re-check after Phase 1: unchanged.

## Project Structure

### Documentation (this feature)

```text
specs/009-ui-tweaks/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/ui.md
└── tasks.md
```

### Source Code (repository root)

```text
apps/web/src/
├── domain/validation/rules/names.ts        # SF-V004 (US1)
├── app/dashboard/preferences.ts            # panels preference (US3)
├── app/panels.ts                           # new: panel collapse store + openPanelOf (US3)
├── app/ui.tsx                              # focusLater expands collapsed panel (US3)
├── app/canvasTooltip.ts                    # new: tooltip store + content builders (US2)
├── components/canvas/CanvasTooltip.tsx     # new: tooltip element (US2)
├── components/canvas/TableNode.tsx         # tooltip triggers (US2)
├── components/canvas/RelationshipEdge.tsx  # tooltip trigger (US2)
├── components/canvas/CanvasControls.tsx    # minimap size (US4)
├── components/shell/{ModelingTools,PanelToggle}.tsx  # (US3)
├── components/properties/PropertiesPanel.tsx         # (US3)
└── components/**, app/**                   # "Project" → "Schema" strings (US5)
services/schema-engine/src/schema_engine/validation/
├── naming.py                               # PLAIN_NAME_ANY_CASE (US1)
└── rules/names.py                          # SF-V004 (US1)
packages/contracts/
├── fixtures/canonical-schema/v1/semantic/v004-*.json  # (US1)
└── naming/README.md
docs/adr/0015-sf-v004-ignores-letter-case.md
```

**Structure Decision**: existing monorepo layout; no new packages.

## Complexity Tracking

None.
