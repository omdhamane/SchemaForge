/**
 * CSV export of one table's rows (feature 017 FR-008): RFC 4180 with CRLF line ends, a header of
 * column names, and every value as text. NULL and "default" are empty fields; a field holding the
 * delimiter, a quote or a line break is quoted, and an empty string is `""` (so importing the file
 * again, feature 011, gives back the same values).
 */
import type { Column } from "../model";

type Value = string | null | undefined;

function field(value: Value): string {
  if (value === null || value === undefined) return "";
  if (value === "" || /[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function rowsToCsv(
  columns: readonly Pick<Column, "id" | "name">[],
  rows: readonly { values: Readonly<Record<string, Value>> }[],
): string {
  const lines = [
    columns.map((c) => field(c.name)).join(","),
    ...rows.map((row) => columns.map((c) => field(row.values[c.id])).join(",")),
  ];
  return `${lines.join("\r\n")}\r\n`;
}
