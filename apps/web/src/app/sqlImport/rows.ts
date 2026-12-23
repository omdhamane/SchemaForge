/**
 * Rows from the script's INSERT statements (feature 014; FR-006 – FR-009). The engine only reads
 * them; here they are matched to a model's tables (the imported one, or the open schema), turned
 * into cell values, appended, and checked with the data editor's own checks (SF-V100 – SF-V108).
 *
 * Every row read is either placed or listed: rows that can't be placed (unknown table or column,
 * wrong number of values, over 1,000 rows) are "skipped" items (SF-I017); placed rows that fail a
 * data check are imported and listed as "flagged" items (SF-I018) with their INSERT line.
 */
import { apply } from "@/domain/commands/core";
import {
  importSqlRows,
  MAX_ROWS,
  rowsOf,
  type ImportedValues,
} from "@/domain/commands/dataCommands";
import type { IdFactory } from "@/domain/ids";
import type { Column, Model, Table } from "@/domain/model";
import { createDefaultValidationEngine } from "@/domain/validation/rules";
import type { ImportInsert, ReadDialect, ReportItem } from "./requestImport";

export const ROWS_NOT_PLACED = "SF-I017";
export const ROW_FLAGGED = "SF-I018";

export interface TableRowCount {
  tableId: string;
  table: string;
  rows: number;
}

export interface PlacedRows {
  /** The target model with the rows appended (unchanged when none were placed). */
  model: Model;
  /** Table ID → the values of each placed row, in script order (for the append command). */
  rows: Record<string, ImportedValues[]>;
  /** Placed rows per table, in the model's table order; tables without rows are left out. */
  counts: TableRowCount[];
  total: number;
  /** SF-I017 and SF-I018 items, by line. */
  report: ReportItem[];
}

const checks = createDefaultValidationEngine();

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** Exact name first, then the only case-insensitive match. */
function byName<T extends { name: string }>(items: readonly T[], name: string): T | undefined {
  const exact = items.find((item) => item.name === name);
  if (exact) return exact;
  const lower = name.toLowerCase();
  return items.find((item) => item.name.toLowerCase() === lower);
}

function cell(column: Column, value: string, readAs: ReadDialect): string {
  // SQL Server has no true/false literals: a bit-style 1/0 goes into a boolean column.
  if (readAs === "sqlserver" && column.dataType === "boolean") {
    if (value === "1") return "true";
    if (value === "0") return "false";
  }
  return value;
}

const lines = (insert: ImportInsert) => {
  const first = insert.rows[0]?.line ?? insert.line;
  const last = insert.rows[insert.rows.length - 1]?.line ?? first;
  return first === last ? `line ${first}` : `lines ${first}–${last}`;
};

export function placeRows(
  target: Model,
  inserts: readonly ImportInsert[],
  readAs: ReadDialect,
  ids: IdFactory,
): PlacedRows {
  const report: ReportItem[] = [];
  const skip = (line: number, message: string, element?: string) =>
    report.push({
      code: ROWS_NOT_PLACED,
      severity: "skipped",
      line,
      message,
      ...(element ? { element } : {}),
    });

  const placed = new Map<string, Array<{ line: number; values: ImportedValues }>>();
  const overflow = new Map<string, { count: number; line: number }>();

  for (const insert of inserts) {
    const count = plural(insert.rows.length, "row");
    const verb = insert.rows.length === 1 ? "isn't" : "aren't";
    const table = byName(target.schema.tables, insert.table);
    if (!table) {
      skip(
        insert.line,
        `There's no table ${insert.table}; its ${count} on ${lines(insert)} ${verb} imported.`,
        `table ${insert.table}`,
      );
      continue;
    }
    const columns = mapColumns(table, insert);
    if (typeof columns === "string") {
      skip(
        insert.line,
        `${columns}; ${count} on ${lines(insert)} ${verb} imported.`,
        `table ${table.name}`,
      );
      continue;
    }
    const list = placed.get(table.id) ?? [];
    placed.set(table.id, list);
    const room = MAX_ROWS - rowsOf(target, table.id).length;
    for (const row of insert.rows) {
      if (row.values.length !== columns.length) {
        skip(
          row.line,
          `This row has ${plural(row.values.length, "value")} for ${plural(columns.length, "column")} of ${table.name}; it isn't imported.`,
          `table ${table.name}`,
        );
        continue;
      }
      if (list.length >= room) {
        const over = overflow.get(table.id);
        overflow.set(table.id, { count: (over?.count ?? 0) + 1, line: over?.line ?? row.line });
        continue;
      }
      const values: Record<string, string | null> = {};
      row.values.forEach((value, i) => {
        const column = columns[i]!;
        if (value === null) values[column.id] = null;
        else if (typeof value === "string") values[column.id] = cell(column, value, readAs);
        // DEFAULT: not set, so the column's default applies.
      });
      list.push({ line: row.line, values });
    }
  }

  for (const [tableId, { count, line }] of overflow) {
    const name = target.schema.tables.find((t) => t.id === tableId)!.name;
    const existing = rowsOf(target, tableId).length;
    skip(
      line,
      `Table ${name} can hold at most 1,000 rows${existing > 0 ? ` (it has ${plural(existing, "row")})` : ""}; ` +
        `${plural(count, "more row isn't", "more rows aren't")} imported (from line ${line} on).`,
      `table ${name}`,
    );
  }

  const rows: Record<string, ImportedValues[]> = {};
  for (const [tableId, list] of placed)
    if (list.length > 0) rows[tableId] = list.map((r) => r.values);
  const counts = target.schema.tables
    .filter((t) => rows[t.id])
    .map((t) => ({ tableId: t.id, table: t.name, rows: rows[t.id]!.length }));
  const total = counts.reduce((sum, c) => sum + c.rows, 0);

  let model = target;
  if (total > 0) {
    const result = apply({ model: target, revision: 0 }, importSqlRows(rows), { ids });
    if (result.ok) {
      model = result.model;
      report.push(...flagged(target, model, placed));
    }
  }
  report.sort((a, b) => a.line - b.line);
  return { model, rows, counts, total, report };
}

function mapColumns(table: Table, insert: ImportInsert): Column[] | string {
  if (insert.columns === null) return table.columns;
  const out: Column[] = [];
  for (const name of insert.columns) {
    const column = byName(table.columns, name);
    if (!column) return `Table ${table.name} has no column ${name}`;
    if (out.includes(column)) return `Column ${column.name} is listed twice`;
    out.push(column);
  }
  return out;
}

/** SF-I018: the data checks' findings on the new rows, with each row's INSERT line. */
function flagged(
  before: Model,
  after: Model,
  placed: Map<string, Array<{ line: number }>>,
): ReportItem[] {
  const lineOf = new Map<string, number>();
  for (const [tableId, list] of placed) {
    const offset = rowsOf(before, tableId).length;
    rowsOf(after, tableId)
      .slice(offset)
      .forEach((row, i) => lineOf.set(row.id, list[i]!.line));
  }
  const tables = new Map(after.schema.tables.map((t) => [t.id, t]));
  const items: ReportItem[] = [];
  for (const issue of checks.validate(after)) {
    if (issue.targetKind !== "row") continue;
    const line = lineOf.get(issue.targetId);
    if (line === undefined) continue;
    const table = issue.tableId ? tables.get(issue.tableId) : undefined;
    const column = table?.columns.find((c) => c.id === issue.columnId);
    const where = column ? `${table!.name}.${column.name}` : (table?.name ?? "");
    items.push({
      code: ROW_FLAGGED,
      severity: "flagged",
      line,
      message: `${where}: ${issue.message}`,
      ...(table ? { element: column ? `column ${where}` : `table ${table.name}` } : {}),
    });
  }
  return items;
}
