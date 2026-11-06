/**
 * Initial table placement (FR-012, data-model.md Layout). New tables, and tables without a layout
 * entry, are placed on the 16 px grid without overlapping existing tables.
 */
import type { Model, Table, TablePosition } from "../model";

export const GRID = 16;

/** Estimated rendered size of a table node, used before React Flow has measured it. */
export function estimateTableSize(table: Table): { width: number; height: number } {
  const HEADER = 40;
  const ROW = 24;
  return { width: 256, height: HEADER + ROW * Math.max(1, table.columns.length) + 16 };
}

export const snap = (value: number): number => Math.round(value / GRID) * GRID;

const ORIGIN = { x: 96, y: 64 };
const CELL = { x: 320, y: 224 }; // multiples of 16, wider than an estimated table plus gap
const COLUMNS = 4;
const GAP = 32;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function intersects(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width + GAP &&
    b.x < a.x + a.width + GAP &&
    a.y < b.y + b.height + GAP &&
    b.y < a.y + a.height + GAP
  );
}

/**
 * First free grid cell (row-major, four cells per row) for a table of the given size, avoiding
 * every table that already has a position. Deterministic for a given model.
 */
export function findFreePosition(model: Model, table: Table): TablePosition {
  const size = estimateTableSize(table);
  const occupied: Rect[] = model.schema.tables.flatMap((t) => {
    const p = model.layout.tables[t.id];
    return p && t.id !== table.id ? [{ ...p, ...estimateTableSize(t) }] : [];
  });
  for (let i = 0; ; i++) {
    const candidate = {
      x: ORIGIN.x + (i % COLUMNS) * CELL.x,
      y: ORIGIN.y + Math.floor(i / COLUMNS) * CELL.y,
    };
    const rect = { ...candidate, ...size };
    if (!occupied.some((other) => intersects(rect, other))) return candidate;
  }
}

/**
 * Bounding box of every positioned table, using measured sizes when known and estimates otherwise.
 * Used to fit the view to all tables, including ones that have never been rendered (and so never
 * measured) because they were off screen. Null when no table has a position.
 */
export function modelBounds(
  model: Model,
  sizes?: ReadonlyMap<string, { width: number; height: number }>,
): { x: number; y: number; width: number; height: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const table of model.schema.tables) {
    const position = model.layout.tables[table.id];
    if (!position) continue;
    const size = sizes?.get(table.id) ?? estimateTableSize(table);
    minX = Math.min(minX, position.x);
    minY = Math.min(minY, position.y);
    maxX = Math.max(maxX, position.x + size.width);
    maxY = Math.max(maxY, position.y + size.height);
  }
  return Number.isFinite(minX)
    ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
    : null;
}
