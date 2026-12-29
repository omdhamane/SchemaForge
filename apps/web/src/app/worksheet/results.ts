/**
 * SQL Worksheet result helpers, all on the rows already in the browser (no new query): the type
 * family of a PostgreSQL type, sorting, per-column statistics and CSV export.
 */
import type { WorksheetColumn } from "./worksheetApi";

export type TypeFamily =
  "number" | "text" | "boolean" | "date" | "time" | "json" | "uuid" | "binary" | "array" | "other";

/** The family of a PostgreSQL type name as the worksheet reports it ("character varying", …). */
export function typeFamily(type: string): TypeFamily {
  const t = type.toLowerCase().trim();
  if (t.endsWith("[]") || t.startsWith("_")) return "array";
  if (
    /^(smallint|integer|bigint|int[248]?|numeric|decimal|real|double precision|float[48]?|money|smallserial|serial|bigserial|oid)\b/.test(
      t,
    )
  )
    return "number";
  if (/^bool(ean)?$/.test(t)) return "boolean";
  if (/^(date|timestamp)/.test(t)) return "date";
  if (/^(time|interval)/.test(t)) return "time";
  if (/^jsonb?$/.test(t)) return "json";
  if (t === "uuid") return "uuid";
  if (t === "bytea") return "binary";
  if (/^(text|character|char|varchar|bpchar|name|citext|xml)\b/.test(t)) return "text";
  return "other";
}

export type Cell = string | null;
export type SortDirection = "ascending" | "descending";

function compare(a: Cell, b: Cell, family: TypeFamily): number {
  if (a === b) return 0;
  // NULL sorts last in both directions, as PostgreSQL does for ASC (and here also for DESC).
  if (a === null) return 1;
  if (b === null) return -1;
  if (family === "number") {
    const x = Number(a);
    const y = Number(b);
    if (Number.isFinite(x) && Number.isFinite(y) && x !== y) return x - y;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The row order for a sort of column `index`, stable, NULL last. Returns row indexes. */
export function sortOrder(
  rows: readonly Cell[][],
  index: number,
  family: TypeFamily,
  direction: SortDirection,
): number[] {
  const order = rows.map((_, i) => i);
  const sign = direction === "ascending" ? 1 : -1;
  order.sort((i, j) => {
    const a = rows[i]![index] ?? null;
    const b = rows[j]![index] ?? null;
    if (a === null || b === null) return compare(a, b, family) || i - j;
    return sign * compare(a, b, family) || i - j;
  });
  return order;
}

export interface ColumnStats {
  count: number;
  nulls: number;
  distinct: number;
  min: string | null;
  max: string | null;
  /** Numeric columns only. */
  mean: number | null;
  /** The most frequent values, most frequent first (at most 5). */
  top: Array<{ value: string; count: number }>;
}

export function columnStats(
  rows: readonly Cell[][],
  index: number,
  family: TypeFamily,
): ColumnStats {
  const counts = new Map<string, number>();
  let nulls = 0;
  let min: string | null = null;
  let max: string | null = null;
  let sum = 0;
  let numeric = 0;
  for (const row of rows) {
    const value = row[index] ?? null;
    if (value === null) {
      nulls++;
      continue;
    }
    counts.set(value, (counts.get(value) ?? 0) + 1);
    if (min === null || compare(value, min, family) < 0) min = value;
    if (max === null || compare(value, max, family) > 0) max = value;
    if (family === "number") {
      const x = Number(value);
      if (Number.isFinite(x)) {
        sum += x;
        numeric++;
      }
    }
  }
  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 5)
    .map(([value, count]) => ({ value, count }));
  return {
    count: rows.length,
    nulls,
    distinct: counts.size,
    min,
    max,
    mean: family === "number" && numeric > 0 ? sum / numeric : null,
    top,
  };
}

function csvField(value: Cell, family: TypeFamily): string {
  if (value === null) return "";
  // A spreadsheet would run a text cell that starts like a formula (CSV injection); numbers such
  // as -5 stay as they are.
  const guarded =
    family !== "number" && /^[=+\-@\t\r]/.test(value) && !Number.isFinite(Number(value))
      ? `'${value}`
      : value;
  return /[",\r\n]/.test(guarded) || guarded !== guarded.trim()
    ? `"${guarded.replaceAll('"', '""')}"`
    : guarded;
}

/** RFC 4180 CSV of the columns and rows (in `order` when given), NULL as an empty field. */
export function toCsv(
  columns: readonly WorksheetColumn[],
  rows: readonly Cell[][],
  order?: readonly number[],
): string {
  const families = columns.map((c) => typeFamily(c.type));
  const lines = [columns.map((c) => csvField(c.name, "text")).join(",")];
  for (const i of order ?? rows.map((_, r) => r)) {
    const row = rows[i]!;
    lines.push(columns.map((_, c) => csvField(row[c] ?? null, families[c]!)).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

/** Tab-separated text of one row, for the clipboard (NULL as an empty field). */
export function rowText(row: readonly Cell[]): string {
  return row.map((value) => value ?? "").join("\t");
}
