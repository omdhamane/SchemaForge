/**
 * Client-side tools over a worksheet result (feature 019; FR-009, FR-010): a type category for the
 * column icon, sorting and column statistics of the loaded rows, and CSV / TSV text. They work
 * only on rows the browser already has (at most the 10,000-row limit).
 */
import type { WorksheetResult } from "./worksheetApi";

export type Cell = string | null;
export type TypeCategory = "number" | "text" | "boolean" | "time" | "json" | "binary" | "other";

/** The visible rows are capped; the count says how many came back. */
export const SHOWN_ROWS = 1000;

export function typeCategory(type: string): TypeCategory {
  const t = type.toLowerCase();
  if (/^(small|big)?(int|integer|serial)\d?\b|^(numeric|decimal|real|double|float|money)/.test(t))
    return "number";
  if (/bool/.test(t)) return "boolean";
  if (/(date|time|interval)/.test(t)) return "time";
  if (/json/.test(t)) return "json";
  if (/bytea/.test(t)) return "binary";
  if (/(char|text|uuid|citext|name|enum)/.test(t)) return "text";
  return "other";
}

function compare(a: Cell, b: Cell, numeric: boolean): number {
  if (a === b) return 0;
  // NULLs sort last in ascending order, as in PostgreSQL.
  if (a === null) return 1;
  if (b === null) return -1;
  if (numeric) {
    const x = Number(a);
    const y = Number(b);
    if (!Number.isNaN(x) && !Number.isNaN(y)) return x - y;
  }
  return a.localeCompare(b, undefined, { numeric: true });
}

export type SortDirection = "ascending" | "descending";

/** A sorted copy of `rows`; the original order is kept for ties. */
export function sortRows(
  rows: readonly Cell[][],
  column: number,
  direction: SortDirection,
  type: string,
): Cell[][] {
  const numeric = typeCategory(type) === "number";
  const sign = direction === "ascending" ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const order = compare(a.row[column] ?? null, b.row[column] ?? null, numeric);
      return order === 0 ? a.index - b.index : sign * order;
    })
    .map((entry) => entry.row);
}

export interface ColumnStats {
  rows: number;
  nulls: number;
  distinct: number;
  min: string | null;
  max: string | null;
}

export function columnStats(rows: readonly Cell[][], column: number, type: string): ColumnStats {
  const numeric = typeCategory(type) === "number";
  const values = new Set<string>();
  let nulls = 0;
  let min: string | null = null;
  let max: string | null = null;
  for (const row of rows) {
    const value = row[column] ?? null;
    if (value === null) {
      nulls += 1;
      continue;
    }
    values.add(value);
    if (min === null || compare(value, min, numeric) < 0) min = value;
    if (max === null || compare(value, max, numeric) > 0) max = value;
  }
  return { rows: rows.length, nulls, distinct: values.size, min, max };
}

const csvField = (value: Cell) =>
  value === null ? "" : /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

/** RFC 4180 CSV with a header row; NULL is an empty field. */
export function toCsv(result: Pick<WorksheetResult, "columns">, rows: readonly Cell[][]): string {
  const lines = [result.columns.map((c) => csvField(c.name)).join(",")];
  for (const row of rows) lines.push(row.map(csvField).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

/** Tab-separated cells for the clipboard; NULL is the word NULL. */
export const toTsv = (cells: readonly Cell[]) =>
  cells.map((v) => (v === null ? "NULL" : v.replace(/[\t\r\n]+/g, " "))).join("\t");

export function resultSummary(result: WorksheetResult, maxRows: number, maxBytes: number): string {
  const rows = `${result.rowCount.toLocaleString()} ${result.rowCount === 1 ? "row" : "rows"}`;
  const time = `${result.elapsedMs.toLocaleString()} ms`;
  return `${rows} · ${time}.${truncationText(result, maxRows, maxBytes, " ")}`;
}

export function truncationText(
  result: Pick<WorksheetResult, "truncated">,
  maxRows: number,
  maxBytes: number,
  prefix = "",
): string {
  if (result.truncated === "rows")
    return `${prefix}Only the first ${maxRows.toLocaleString()} rows are shown.`;
  if (result.truncated === "bytes")
    return `${prefix}The result was cut off at ${Math.round(maxBytes / (1024 * 1024))} MB.`;
  return "";
}
