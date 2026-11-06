# ADR-0003: Fold tall layers after auto-layout so Fit view shows every table

- **Status**: Accepted
- **Date**: 2026-11-06
- **Feature**: `specs/001-visual-schema-editor` (FR-060, FR-062, SC-005; research R7)
- **Deciders**: Project owner (Om Dhamane)
- **Approved**: 2026-11-06 by Om Dhamane (project owner), after architecture review
- **Constitution**: I.4 (deviations recorded as ADR)

## Context

Research R7 chose ELK's `layered` algorithm, left to right, for auto-layout. On the 100-table
performance fixture it puts 15–24 tables into each middle layer, so the result is about
3,950 × 12,050 px. In the editor's canvas (about 1,056 × 852 px on the reference laptop) Fit view
would need about 7 % zoom, but the minimum is 10 %, both in React Flow and in the file format
(`zoomPercent` minimum 10). Fit view therefore showed 71 of 100 tables, contradicting FR-060.

Options measured on the fixture (zoom Fit view needs):

| Option | Result |
|---|---|
| ELK layered, other settings (wrapping, MIN_WIDTH / STRETCH_WIDTH / Coffman–Graham layering, direction DOWN) | 5.4 – 9.9 %: none fits |
| ELK `rectpacking` / `radial` / `mrtree` / `force` | 27 % / 22 % / 7.7 % / 5 %; rectpacking ignores relationships, radial suits trees |
| ELK `stress` | Ignores table sizes: tables overlap |
| Lower the minimum zoom to 5 % | Contract change; tables unreadable at that zoom |
| **Layered, then fold tall layers into side-by-side sub-columns** | **About 21 %**, no contract change |

## Decision

Keep ELK `layered` (R7) and add a deterministic post-processing step,
`foldTallLayers` in `apps/web/src/domain/layout/fold.ts`. It groups tables into layers (columns
whose horizontal extents overlap), then splits any layer taller than a chosen column height into
side-by-side sub-columns. The column height is the one, among evenly spaced candidates, that best
fits the canvas's width-to-height ratio, which the canvas passes with each auto-layout request
(default 1.5). The step keeps layer order left to right, table order within a layer (read the
sub-columns left to right), 48 px between tables and 96 px between layers. It changes nothing
unless it reduces the zoom Fit view needs by at least 25 %, so small diagrams stay exactly as ELK
placed them.

## Consequences

- The 100-table fixture lays out at 4,992 × 3,992 px; Fit view shows all 100 tables. The perf suite
  now fails if Fit view after auto-layout shows fewer than 100 tables (`tablesRenderedAfterFit`).
- No contract change: the 10 % minimum zoom stays.
- ELK's edge routes were never used (React Flow draws its own edges), so folding cannot break
  them. Edges between folded sub-columns may run vertically within a layer's area.
- Auto-layout timing is unchanged in practice (the step is linear per candidate; 3 runs: 0.98 –
  1.34 s worst, budget 2 s).
- The same canvas shape can give a different arrangement on a differently sized window; layout
  remains deterministic for the same model, sizes and window shape.
