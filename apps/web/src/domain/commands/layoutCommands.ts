/**
 * Layout commands. Positions change only the layout section, never the schema (FR-063).
 * Positions are snapped to the 16 px grid when the move ends (data-model.md Layout).
 * US5 (T088) adds auto-layout and viewport commands here.
 */
import { defineCommand } from "./core";
import { ok, reject } from "./helpers";
import { snap } from "../layout/placement";
import { findTable, type TablePosition } from "../model";

/** Moves a table to a position (snapped to the grid). Used by the Properties X/Y fields. */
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
