/**
 * Table data commands (feature 010; FR-001 – FR-003, FR-013 – FR-016). Rows live in the model's
 * `data` section, so every change is a command: one undo step, dirty tracking, Save and autosave
 * work as for schema changes. A table without rows has no `data` entry (serialize.ts leaves it out).
 */
import type { Row } from "contracts";
import type { Model } from "../model";
import { generateRows, type GenerateRequest } from "../data/generate";
import { defineCommand, type CommandOutcome } from "./core";

/** Most rows a table can hold (FR-001, canonical schema `maxItems`). */
export const MAX_ROWS = 1000;
export const TOO_MANY_ROWS = "A table holds at most 1,000 rows.";

/** A cell's new state: a value, NULL, or not set (`undefined`: its default applies). */
export type CellInput = string | null | undefined;

const ok = (model: Model): CommandOutcome => ({ ok: true, model });
const reject = (reason: string): CommandOutcome => ({ ok: false, reason });

/** The rows of a table (empty when it has none). */
export function rowsOf(model: Model, tableId: string): readonly Row[] {
  return model.data?.tables[tableId]?.rows ?? [];
}

/** The model with `rows` as the table's rows; no entry (and no `data`) when there are none. */
export function withRows(model: Model, tableId: string, rows: readonly Row[]): Model {
  const tables = { ...(model.data?.tables ?? {}) };
  if (rows.length === 0) delete tables[tableId];
  else tables[tableId] = { rows: [...rows] as [Row, ...Row[]] };
  const { data: _data, ...rest } = model;
  return Object.keys(tables).length === 0 ? rest : { ...rest, data: { tables } };
}

/** FR-003: the model without the data of `tableId` (used by table.delete). */
export function withoutTableData(model: Model, tableId: string): Model {
  return model.data?.tables[tableId] ? withRows(model, tableId, []) : model;
}

/** FR-003: the model without `columnId`'s values in `tableId` (used by column.delete). */
export function withoutColumnData(model: Model, tableId: string, columnId: string): Model {
  const rows = rowsOf(model, tableId);
  if (!rows.some((row) => columnId in row.values)) return model;
  return withRows(
    model,
    tableId,
    rows.map((row) => {
      const { [columnId]: _removed, ...values } = row.values;
      return { ...row, values };
    }),
  );
}

function setValue(row: Row, columnId: string, value: CellInput): Row {
  const { [columnId]: _old, ...rest } = row.values;
  return { ...row, values: value === undefined ? rest : { ...rest, [columnId]: value } };
}

const tableExists = (model: Model, tableId: string) =>
  model.schema.tables.some((t) => t.id === tableId);

/** Adds an empty row (every cell not set) at `index` (default: the end). */
export function addRow(tableId: string, index?: number) {
  return defineCommand("data.addRow", (model, ctx) => {
    if (!tableExists(model, tableId)) return reject("Table not found");
    const rows = [...rowsOf(model, tableId)];
    if (rows.length >= MAX_ROWS) return reject(TOO_MANY_ROWS);
    const at = Math.max(0, Math.min(index ?? rows.length, rows.length));
    rows.splice(at, 0, { id: ctx.ids.newId("row"), values: {} });
    return ok(withRows(model, tableId, rows));
  });
}

/** Sets one cell to a value, NULL, or not set. */
export function setCell(tableId: string, rowId: string, columnId: string, value: CellInput) {
  return defineCommand("data.setCell", (model) => {
    const rows = rowsOf(model, tableId);
    const index = rows.findIndex((row) => row.id === rowId);
    if (index < 0) return reject("Row not found");
    const current = rows[index]!.values[columnId];
    const present = columnId in rows[index]!.values;
    if (current === value && (value !== undefined || !present)) return ok(model);
    if (value === undefined && !present) return ok(model);
    const next = [...rows];
    next[index] = setValue(rows[index]!, columnId, value);
    return ok(withRows(model, tableId, next));
  });
}

/** Deletes rows. */
export function deleteRows(tableId: string, rowIds: readonly string[]) {
  return defineCommand("data.deleteRows", (model) => {
    const remove = new Set(rowIds);
    const rows = rowsOf(model, tableId);
    if (!rows.some((row) => remove.has(row.id))) return reject("Row not found");
    return ok(
      withRows(
        model,
        tableId,
        rows.filter((row) => !remove.has(row.id)),
      ),
    );
  });
}

export interface PasteResult {
  /** Columns of the pasted block that didn't fit and were left out. */
  droppedColumns: number;
  /** Rows added to hold the block. */
  addedRows: number;
}

/** What pasting `block` at (`rowIndex`, `columnIndex`) would do, or a refusal reason. */
export function pastePlan(
  model: Model,
  tableId: string,
  rowIndex: number,
  columnIndex: number,
  block: readonly (readonly (string | null)[])[],
): PasteResult | string {
  const table = model.schema.tables.find((t) => t.id === tableId);
  if (!table) return "Table not found";
  const width = Math.max(0, ...block.map((line) => line.length));
  const fits = Math.max(0, table.columns.length - columnIndex);
  const needed = rowIndex + block.length;
  const rows = rowsOf(model, tableId).length;
  if (needed > MAX_ROWS) return TOO_MANY_ROWS;
  return { droppedColumns: Math.max(0, width - fits), addedRows: Math.max(0, needed - rows) };
}

/** Pastes `block` (empty field = NULL) from the given cell, adding rows as needed (US3). */
export function pasteCells(
  tableId: string,
  rowIndex: number,
  columnIndex: number,
  block: readonly (readonly (string | null)[])[],
) {
  return defineCommand("data.paste", (model, ctx) => {
    const plan = pastePlan(model, tableId, rowIndex, columnIndex, block);
    if (typeof plan === "string") return reject(plan);
    const table = model.schema.tables.find((t) => t.id === tableId)!;
    const rows = [...rowsOf(model, tableId)];
    while (rows.length < rowIndex + block.length)
      rows.push({ id: ctx.ids.newId("row"), values: {} });
    block.forEach((line, r) => {
      let row = rows[rowIndex + r]!;
      line.forEach((value, c) => {
        const column = table.columns[columnIndex + c];
        if (column) row = setValue(row, column.id, value);
      });
      rows[rowIndex + r] = row;
    });
    return ok(withRows(model, tableId, rows));
  });
}

/** Feature 011: what one imported CSV row sets (column ID → value or NULL; absent = not set). */
export type ImportedValues = Readonly<Record<string, string | null>>;

/** Imports rows from a CSV file (feature 011, FR-005): appended, or replacing the table's rows. */
export function importRows(
  tableId: string,
  rows: readonly ImportedValues[],
  mode: "append" | "replace",
) {
  return defineCommand("data.importRows", (model, ctx) => {
    if (!tableExists(model, tableId)) return reject("Table not found");
    const kept = mode === "replace" ? [] : rowsOf(model, tableId);
    if (kept.length + rows.length > MAX_ROWS) {
      return reject(
        `The table has ${kept.length} rows; ${rows.length} more would exceed 1,000. Choose Replace or a smaller file.`,
      );
    }
    const added = rows.map((values) => ({ id: ctx.ids.newId("row"), values: { ...values } }));
    return ok(withRows(model, tableId, [...kept, ...added]));
  });
}

/** Adds generated sample rows to several tables at once (feature 011, FR-016). */
export function generateSampleRows(request: GenerateRequest) {
  return defineCommand("data.generateRows", (model, ctx) => {
    const result = generateRows(model, request, () => ctx.ids.newId("row"));
    if (!result.ok) return reject(result.reason);
    let next = model;
    for (const [tableId, rows] of Object.entries(result.rows)) {
      const kept = request.replace ? [] : rowsOf(model, tableId);
      next = withRows(next, tableId, [...kept, ...rows]);
    }
    return ok(next);
  });
}

/**
 * Feature 014: appends the rows of a SQL script's INSERT statements to several tables at once
 * (one undo step). Refused as a whole if a table is missing or would pass 1,000 rows.
 */
export function importSqlRows(rows: Readonly<Record<string, readonly ImportedValues[]>>) {
  return defineCommand("data.importSqlRows", (model, ctx) => {
    let next = model;
    for (const [tableId, added] of Object.entries(rows)) {
      if (!tableExists(model, tableId)) return reject("Table not found");
      const kept = rowsOf(model, tableId);
      if (kept.length + added.length > MAX_ROWS) return reject(TOO_MANY_ROWS);
      const fresh = added.map((values) => ({ id: ctx.ids.newId("row"), values: { ...values } }));
      next = withRows(next, tableId, [...kept, ...fresh]);
    }
    return ok(next);
  });
}
