/**
 * Which row a sandbox error belongs to (feature 010; FR-042; contracts/sql-inserts.md). The engine
 * writes `-- Row <row ID>` before every INSERT; an error on line `n` of the script belongs to the
 * row of the nearest comment above it, if that comment's INSERT statement holds the line.
 */
import type { Model } from "@/domain/model";

const ROW_COMMENT = /^-- Row (row_[0-9A-HJKMNP-TV-Z]{26})$/;

/** The row ID for an error on 1-based `line`, or null when the line isn't in an INSERT. */
export function rowIdForLine(script: string, line: number): string | null {
  const lines = script.split("\n");
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    const text = lines[i]!;
    const match = ROW_COMMENT.exec(text);
    if (match) return i + 1 < line ? match[1]! : null;
    // A blank line ends a statement: the error is not in the statement under a row comment.
    if (text === "" && i < line - 1) return null;
  }
  return null;
}

export interface RowPlace {
  tableId: string;
  tableName: string;
  /** 1-based row number in the table's data. */
  row: number;
}

/** Where a row is in the model, or null when it isn't there (any more). */
export function placeOfRow(model: Model, rowId: string): RowPlace | null {
  for (const [tableId, data] of Object.entries(model.data?.tables ?? {})) {
    const index = data?.rows.findIndex((r) => r.id === rowId) ?? -1;
    if (index >= 0) {
      const table = model.schema.tables.find((t) => t.id === tableId);
      return { tableId, tableName: table?.name ?? tableId, row: index + 1 };
    }
  }
  return null;
}
