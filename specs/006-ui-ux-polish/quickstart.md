# Quickstart: validate the UI/UX polish

**Feature**: [spec.md](spec.md) · **Contracts**: [ui-commands.md](contracts/ui-commands.md),
[layout.md](contracts/layout.md)

## 1. Prerequisites

Node 24 + pnpm 10, Docker (for the stack journeys). From the repository root:

```bash
pnpm install
```

## 2. Static checks and unit/component tests

```bash
tools\verify.cmd
```

Expected: format, lint (including the token rule of research R9: 0 colours outside the tokens),
types, contracts and unit/component tests PASS. The new history tests cover grouping, the 100-entry
limit, the redo branch, clean/dirty and clearing (SC-001).

## 3. Editor journeys without the stack (US1, US3, US5, US6)

```bash
pnpm --filter web e2e
```

Expected: the existing editor journeys pass unchanged in behaviour (SC-008), plus the new ones with
axe on every state (SC-006):

- undo and redo of every change type, including in-field text undo;
- in-place renames; Enter adds a column; the type combobox;
- relationships from the menus with the summary sentence;
- Move… without dragging; focus never hidden at the canvas edges.

## 4. Dashboard and navigation with the stack (US2, US4)

```bash
docker compose up --build -d --wait
```

```bash
pnpm --filter web e2e:container
```

Expected: the shared header and help on every route, breadcrumb back to Projects in one activation
(SC-004), project cards, sort kept across visits, search with the match count, up to 4 recent
projects, the empty and loading states.

## 5. Performance (SC-002)

```bash
pnpm --filter web perf -- --grep undo
```

Expected: undo and redo on the 100-table / 1,000-column fixture take effect within 100 ms (p95).

## 6. Manual checks (record in `checklists/visual-review.md`)

1. Screenshots at 1440 × 900 and 1024 × 768 of the dashboard (empty, loading, with projects),
   editor (empty, with tables, a table selected), sandbox panel, sign-in and sign-up, side by side
   with the reference; note any difference with a reason (SC-005).
2. WCAG 2.2: 2.4.11 (focus a table at each canvas edge), 2.5.7 (move a table with clicks only),
   2.5.8 (measure every target), 3.2.6 (help at the same place on every page) (SC-006).
3. Keyboard only: create a table with 10 typed columns in under 60 s, and count key presses
   against today's flow (SC-003).
4. Reduced motion on: no skeleton animation or transitions.

## 7. Full verification

```bash
tools\verify.cmd full
```

Expected: every step PASS.
