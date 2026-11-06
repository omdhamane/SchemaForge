/**
 * Layout commands (T088, FR-061–FR-063, FR-087). Positions and the viewport change only the layout
 * section, never the schema. Table positions are snapped to the 16 px grid when the move ends
 * (data-model.md Layout). Moving tables is a real change (it is saved and marks the model dirty);
 * changing the viewport is view-only (saved with the next save, never "unsaved").
 */
import { defineCommand } from "./core";
import { ok, reject } from "./helpers";
import { snap } from "../layout/placement";
import { findTable, type Model, type TablePosition, type Viewport } from "../model";

export const MIN_ZOOM_PERCENT = 10;
export const MAX_ZOOM_PERCENT = 400;

/** Moves a table to a position, snapped to the grid (drag stop, keyboard move, X/Y fields). */
export function moveTable(tableId: string, position: TablePosition) {
  return defineCommand("table.move", (model) => {
    if (!findTable(model, tableId)) return reject("Table not found");
    const next = { x: snap(position.x), y: snap(position.y) };
    const current = model.layout.tables[tableId];
    if (current && current.x === next.x && current.y === next.y) return ok(model);
    return ok({
      ...model,
      layout: { ...model.layout, tables: { ...model.layout.tables, [tableId]: next } },
    });
  });
}

/**
 * Applies an auto-layout result in one step (one revision): every listed table moves to its
 * snapped position; tables not listed keep theirs; unknown table IDs are ignored (FR-062).
 */
export function autoLayoutApply(positions: Readonly<Record<string, TablePosition>>) {
  return defineCommand("layout.auto", (model) => {
    const tableIds = new Set(model.schema.tables.map((t) => t.id));
    const tables: Model["layout"]["tables"] = { ...model.layout.tables };
    let changed = false;
    for (const [tableId, position] of Object.entries(positions)) {
      if (!tableIds.has(tableId)) continue;
      const next = { x: snap(position.x), y: snap(position.y) };
      const current = tables[tableId];
      if (current && current.x === next.x && current.y === next.y) continue;
      tables[tableId] = next;
      changed = true;
    }
    return changed ? ok({ ...model, layout: { ...model.layout, tables } }) : ok(model);
  });
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Records the canvas viewport (FR-060, FR-087): x/y rounded to integers, zoom as an integer
 * percentage clamped to 10–400. View-only: it is saved, but never makes the model dirty.
 */
export function setViewport(viewport: Viewport) {
  return defineCommand(
    "canvas.viewport",
    (model) => {
      if (![viewport.x, viewport.y, viewport.zoomPercent].every(Number.isFinite)) {
        return reject("Viewport values must be finite numbers");
      }
      const next: Viewport = {
        x: Math.round(viewport.x) + 0, // + 0 turns -0 into 0
        y: Math.round(viewport.y) + 0,
        zoomPercent: clamp(Math.round(viewport.zoomPercent), MIN_ZOOM_PERCENT, MAX_ZOOM_PERCENT),
      };
      const current = model.layout.viewport;
      if (
        current.x === next.x &&
        current.y === next.y &&
        current.zoomPercent === next.zoomPercent
      ) {
        return ok(model);
      }
      return ok({ ...model, layout: { ...model.layout, viewport: next } });
    },
    { viewOnly: true },
  );
}
