# Implementation Plan: UI/UX polish

**Branch**: `006-ui-ux-polish` | **Date**: 2026-11-19 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/006-ui-ux-polish/spec.md`

## Summary

The editor, dashboard, sandbox and sign-in pages are brought to the SchemaForge reference design and
the editor gains the missing editing basics. The work is all in `apps/web` and
`packages/design-tokens`; no service, API, file format or CSP changes (FR-050, FR-051).

- **Undo and redo**: snapshots of the immutable model, kept by the editor store around `dispatch()`:
  100 entries, grouped per user action, revision-aware so "undo back to saved" is clean. Mod+Z and
  Mod+Shift+Z yield to text fields (R1 – R3).
- **Faster editing**: in-place renames on the canvas (double-click, F2), Enter adds the next column,
  a searchable type combobox built on the existing command component (R4 – R6).
- **Relationships and panel**: the existing relationship dialog reached from table and column menus
  and the tools rail, with a plain-language summary; a properties panel that starts with a summary
  and has collapsible sections (R7).
- **Layout and look**:
  - one 64 px header on every route and a 48 px editor bar with the breadcrumb, the save status and
    the actions;
  - card-style Modeling Tools;
  - design tokens extended with spacing, radius, elevation, layout and type, enforced by a lint
    rule;
  - shared empty and loading states (R8 – R10).
- **Dashboard**: project cards, sort, the hero search, up to 4 recent projects and quick actions, all
  client-side, with per-user `localStorage` for recents and preferences (R11).
- **Accessibility**: fixes for the four WCAG 2.2 gaps the automated checks miss (A1 – A4; R12).

## Technical Context

**Language/Version**: TypeScript 5.9, React 19 (`apps/web`); Node 24 for tooling

**Primary Dependencies**: existing only: React Flow (`@xyflow/react`), zustand, Radix UI, cmdk,
lucide-react, Tailwind (via the design tokens). No new runtime dependency (IX.2).

**Storage**: browser memory (change history), `localStorage` per signed-in user (recents,
preferences; [data-model.md](data-model.md)). No server storage.

**Testing**: Vitest + Testing Library (unit, component), Playwright with axe (e2e: `e2e`,
`e2e:services`, `e2e:container`), the existing perf suite; manual WCAG 2.2 and visual review
checklists (V.8).

**Target Platform**: current desktop Chrome, Firefox, Edge and Safari, 1024 px wide and up (smaller
stays usable).

**Project Type**: web application (front end only for this feature).

**Performance Goals**: undo and redo within 100 ms on the 100-table / 1,000-column fixture (SC-002);
no regression of the existing perf budgets (SQL export preview, canvas).

**Constraints**:

- CSP unchanged (`style-src 'self'`, no inline `<style>`, no new origins);
- all colours, spacing and type from the tokens (VIII.3);
- WCAG 2.2 AA;
- every existing command, shortcut and keyboard path kept, except F2's documented change
  ([contracts/ui-commands.md](contracts/ui-commands.md)).

**Scale/Scope**: 6 user stories; about 15 components changed or added; 7 new commands; up to 100
history entries; dashboards of up to a few hundred projects.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Article | Requirement | Pre-research | Post-design | Evidence |
| --- | --- | --- | --- | --- |
| I.1 – I.2 | spec, plan, tasks; requirement IDs | ✅ spec with 5 clarifications | ✅ | contracts and tasks cite FR/SC IDs |
| I.3 | analyze before implement | ⏳ after `/speckit-tasks` | ⏳ | — |
| I.4 | deviations as ADRs or as-built notes | ✅ | ✅ | F2 behaviour change recorded in R4 and the commands contract; no architectural change, so no ADR |
| II.1 – II.4 | ownership, no shared DB, no source imports, thin gateway | ✅ | ✅ | front end only; no service touched |
| III.1 – III.6 | contracts, versioning, generated clients | ✅ | ✅ | no API change; existing generated clients reused (FR-051) |
| IV.1 – IV.8 | security | ✅ | ✅ | CSP unchanged; `localStorage` keys use the user ID, never the email or tokens; no secrets; recents per user (edge case) |
| V.1 – V.2 | test-first domain logic; 80 % | ✅ | ✅ | the history (grouping, limit, redo branch, clean state) is pure store logic, tested first |
| V.4 | contract tests | n/a | n/a | no API contract change |
| V.5 | e2e per journey | ✅ | ✅ | an e2e per user story, axe on each new state |
| V.6 | negative tests | ✅ | ✅ | read-only undo refused; invalid in-place names; another user's recents never shown |
| V.8 | recorded evidence | ✅ | ✅ | `checklists/visual-review.md` (screenshots, WCAG 2.2 manual checks), perf results |
| VI | coding standards | ✅ | ✅ | existing ESLint/stylelint, plus the token rule (R9) |
| VII | observability | n/a | n/a | no service; no new logs |
| VIII.1 | WCAG 2.2 AA | ✅ | ✅ | gaps A1 – A4 closed (R12); combobox per WAI-ARIA 1.2 |
| VIII.2 | non-drag alternatives | ✅ | ✅ | Move… dialog (2.5.7); relationships from menus; in-place edit by F2 |
| VIII.3 | tokens only | ✅ | ✅ | tokens extended (R9); lint rule fails on hard-coded colours |
| VIII.4 | no contradictory cardinality | ✅ | ✅ | relationship summary sentence derived from the constraints (R7) |
| IX.1 – IX.2 | no new infrastructure; vertical slices | ✅ | ✅ | no infrastructure; undo first (P1), then layout, then the P2 slices |
| X | definition of done | ✅ | ✅ | quickstart §2 – §7 |

**Result**: PASS before research and after design. No violations; Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/006-ui-ux-polish/
├── plan.md              # This file
├── research.md          # Phase 0: R1 – R13
├── data-model.md        # Phase 1: history, recents, preferences
├── quickstart.md        # Phase 1: validation guide
├── contracts/
│   ├── ui-commands.md   # new and changed commands, shortcuts, announcements
│   └── layout.md        # header, editor bar, rails, dashboard, states, dialogs, breakpoints
├── checklists/
│   ├── requirements.md  # spec quality (done)
│   └── visual-review.md # created during implementation (V.8)
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
packages/design-tokens/
├── tokens.json                    # + spacing, radius, elevation, layout, type, canvas, card border (R9)
└── tests/                         # contrast tests extended to the new pairs

apps/web/src/
├── app/
│   ├── store.tsx                  # + history: past/future, transaction(), undo(), redo() (R1, R2)
│   ├── history/labels.ts          # command type → announcement phrase (R2)
│   ├── shortcuts.ts               # + yieldToTextEntry (R3)
│   ├── commands.ts                # + new command IDs
│   ├── registerHistoryCommands.ts # model.undo, model.redo
│   ├── registerCanvasActions.ts   # nodes.search, table.moveDialog, relationship.createFrom
│   └── dashboard/                 # recentProjects.ts, preferences.ts (R11)
├── components/
│   ├── shell/                     # AppHeader (all routes), EditorBar, Breadcrumb, ModelingTools (cards)
│   ├── common/                    # EmptyState, Skeleton, IconTile
│   ├── canvas/                    # TableNode in-place editing; focus inset; attribution target
│   ├── properties/                # SummaryCard, collapsible sections, TypeCombobox
│   ├── dialogs/                   # CreateRelationshipDialog (prefill, summary), MoveTableDialog, SearchNodesDialog
│   ├── dashboard/                 # Dashboard (hero search, quick actions, recent, sort), ProjectCard
│   ├── auth/, sandbox/, revisions/ # restyled with the shared header and panel style
│   └── ui/                        # existing Radix/cmdk wrappers (combobox from command.tsx)
└── index.css                      # token classes only

apps/web/tests/
├── unit/app/history.test.ts, dashboard/*.test.ts
├── component/…                    # new components
├── e2e/ui-us*.spec.ts             # one per user story (+ updates of existing locators)
└── perf/undo.perf.spec.ts         # SC-002
```

**Structure Decision**: Front-end feature in the existing web app and the design-tokens package.
Components are grouped as today (`shell`, `canvas`, `properties`, `dialogs`, `dashboard`), with
a new `common` folder for the shared empty and loading states.

## Complexity Tracking

No violations to justify.
