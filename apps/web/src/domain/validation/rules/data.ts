/**
 * Data checks SF-V100 – SF-V108 (feature 010; specs/010-table-data/contracts/data-checks.md).
 * Mirrors services/schema-engine/src/schema_engine/validation/rules/data.py; parity is proven by
 * the shared `semantic/data-*.json` fixtures. Every hit targets a row (`targetKind: "row"`), with
 * the cell's column in `columnId` for cell checks.
 *
 * A value that is not set or NULL is never compared, and neither is one that fails SF-V101 –
 * SF-V103 or SF-V108. Foreign keys whose tables or columns don't exist are skipped (SF-V090).
 */
import { checkValue, INVALID, OUT_OF_PRECISION, TOO_LONG, valueKey } from "../../data/values";
import type { Column, Model, Table } from "../../model";
import type { Row } from "contracts";
import type { Rule, RuleHit } from "../engine";

interface TableRows {
  table: Table | undefined;
  tableId: string;
  rows: readonly Row[];
}

const tableRowsCache = new WeakMap<Model, TableRows[]>();

function tableRows(model: Model): TableRows[] {
  const cached = tableRowsCache.get(model);
  if (cached) return cached;
  const byId = new Map(model.schema.tables.map((t) => [t.id, t]));
  const out = Object.entries(model.data?.tables ?? {}).flatMap(([tableId, data]) =>
    data ? [{ table: byId.get(tableId), tableId, rows: data.rows }] : [],
  );
  tableRowsCache.set(model, out);
  return out;
}

function validValue(column: Column, row: Row): string | null {
  const value = row.values[column.id];
  if (value === undefined || value === null || checkValue(column, value) !== null) return null;
  return value;
}

function rowKey(columns: readonly Column[], row: Row): string | null {
  const parts: string[] = [];
  for (const column of columns) {
    const value = validValue(column, row);
    if (value === null) return null;
    parts.push(valueKey(column, value));
  }
  return JSON.stringify(parts);
}

function columnsOf(table: Table, ids: readonly string[]): Column[] | null {
  const byId = new Map(table.columns.map((c) => [c.id, c]));
  const found = ids.map((id) => byId.get(id));
  return found.every((c) => c !== undefined) ? (found as Column[]) : null;
}

const hit = (
  tableId: string,
  row: Row,
  message: string,
  columnId: string | null = null,
): RuleHit => ({
  targetKind: "row",
  targetId: row.id,
  tableId,
  columnId,
  message,
});

const V100: Rule = {
  code: "SF-V100",
  severity: "error",
  check: (model) => {
    const hits: RuleHit[] = [];
    for (const { table, tableId, rows } of tableRows(model)) {
      if (!table) continue;
      for (const row of rows) {
        for (const column of table.columns) {
          if (column.nullable) continue;
          const missing =
            column.id in row.values
              ? row.values[column.id] === null
              : column.default === null && !column.identity;
          if (missing) hits.push(hit(tableId, row, "Can't be NULL.", column.id));
        }
      }
    }
    return hits;
  },
};

function valueMessage(code: string, column: Column): string {
  if (code === TOO_LONG) return `Longer than ${column.length ?? 1} characters.`;
  if (code === OUT_OF_PRECISION)
    return `Doesn't fit numeric(${column.precision}, ${column.scale ?? 0}).`;
  return `Not a valid ${column.dataType}.`;
}

function valueRule(code: string): Rule {
  return {
    code,
    severity: "error",
    check: (model) => {
      const hits: RuleHit[] = [];
      for (const { table, tableId, rows } of tableRows(model)) {
        if (!table) continue;
        for (const row of rows) {
          for (const column of table.columns) {
            const value = row.values[column.id];
            if (value === undefined || value === null || checkValue(column, value) !== code)
              continue;
            hits.push(hit(tableId, row, valueMessage(code, column), column.id));
          }
        }
      }
      return hits;
    },
  };
}

function* keySets(table: Table): Generator<[string, Column[], string]> {
  if (table.primaryKey) {
    const columns = columnsOf(table, table.primaryKey.columnIds);
    if (columns?.length) yield ["SF-V104", columns, "primary key"];
  }
  for (const unique of table.uniqueConstraints) {
    const columns = columnsOf(table, unique.columnIds);
    if (columns?.length) yield ["SF-V105", columns, "unique key"];
  }
  for (const index of table.indexes) {
    if (!index.unique) continue;
    const columns = columnsOf(table, index.columnIds);
    if (columns?.length) yield ["SF-V105", columns, "unique index"];
  }
}

function duplicates(code: string): Rule {
  return {
    code,
    severity: "error",
    check: (model) => {
      const hits: RuleHit[] = [];
      for (const { table, tableId, rows } of tableRows(model)) {
        if (!table) continue;
        for (const [keyCode, columns, label] of keySets(table)) {
          if (keyCode !== code) continue;
          const seen = new Map<string, number>();
          rows.forEach((row, index) => {
            const key = rowKey(columns, row);
            if (key === null) return;
            const first = seen.get(key);
            if (first !== undefined) hits.push(hit(tableId, row, `Same ${label} as row ${first}.`));
            else seen.set(key, index + 1);
          });
        }
      }
      return hits;
    },
  };
}

interface Link {
  childTableId: string;
  parentTableId: string;
  childColumns: Column[];
  parentColumns: Column[];
  parentRows: Map<string, Row>;
}

const linksCache = new WeakMap<Model, Link[]>();

function links(model: Model): Link[] {
  const cached = linksCache.get(model);
  if (cached) return cached;
  const tables = new Map(model.schema.tables.map((t) => [t.id, t]));
  const rows = new Map(
    tableRows(model)
      .filter((d) => d.table)
      .map((d) => [d.tableId, d.rows]),
  );
  const out: Link[] = [];
  for (const fk of model.schema.foreignKeys) {
    const child = tables.get(fk.childTableId);
    const parent = tables.get(fk.parentTableId);
    if (!child || !parent) continue;
    const childColumns = columnsOf(child, fk.childColumnIds);
    const parentColumns = columnsOf(parent, fk.parentColumnIds);
    if (!childColumns?.length || !parentColumns?.length) continue;
    if (childColumns.length !== parentColumns.length) continue;
    const parentRows = new Map<string, Row>();
    for (const row of rows.get(parent.id) ?? []) {
      const key = rowKey(parentColumns, row);
      if (key !== null && !parentRows.has(key)) parentRows.set(key, row);
    }
    out.push({
      childTableId: child.id,
      parentTableId: parent.id,
      childColumns,
      parentColumns,
      parentRows,
    });
  }
  linksCache.set(model, out);
  return out;
}

const V106: Rule = {
  code: "SF-V106",
  severity: "error",
  check: (model) => {
    const rows = new Map(
      tableRows(model)
        .filter((d) => d.table)
        .map((d) => [d.tableId, d.rows]),
    );
    const names = new Map(model.schema.tables.map((t) => [t.id, t.name]));
    const hits: RuleHit[] = [];
    for (const link of links(model)) {
      for (const row of rows.get(link.childTableId) ?? []) {
        const key = rowKey(link.childColumns, row);
        if (key === null || link.parentRows.has(key)) continue;
        const columns = link.parentColumns.map((c) => c.name).join(", ");
        const shown = link.childColumns.map((c) => row.values[c.id] ?? "").join(", ");
        const message = `No row in ${names.get(link.parentTableId)} has (${columns}) = (${shown}).`;
        hits.push(hit(link.childTableId, row, message));
      }
    }
    return hits;
  },
};

/** Row ID → IDs of the other rows it references (INSERT ordering and SF-V107). */
export function rowDependencies(model: Model): Map<string, string[]> {
  const rows = new Map(
    tableRows(model)
      .filter((d) => d.table)
      .map((d) => [d.tableId, d.rows]),
  );
  const edges = new Map<string, string[]>();
  for (const tableRowList of rows.values()) for (const row of tableRowList) edges.set(row.id, []);
  for (const link of links(model)) {
    for (const row of rows.get(link.childTableId) ?? []) {
      const key = rowKey(link.childColumns, row);
      const parent = key === null ? undefined : link.parentRows.get(key);
      if (parent && parent.id !== row.id) edges.get(row.id)!.push(parent.id);
    }
  }
  return edges;
}

/** IDs of rows on a reference cycle (Tarjan's strongly connected components, iterative). */
export function cyclicRows(model: Model): Set<string> {
  const edges = rowDependencies(model);
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cyclic = new Set<string>();
  let counter = 0;
  for (const start of edges.keys()) {
    if (index.has(start)) continue;
    const work: Array<[string, number]> = [[start, 0]];
    while (work.length > 0) {
      const [node, i] = work.pop()!;
      if (i === 0) {
        index.set(node, counter);
        low.set(node, counter);
        counter++;
        stack.push(node);
        onStack.add(node);
      }
      const targets = edges.get(node)!;
      if (i < targets.length) {
        work.push([node, i + 1]);
        const target = targets[i]!;
        if (!index.has(target)) work.push([target, 0]);
        else if (onStack.has(target)) low.set(node, Math.min(low.get(node)!, index.get(target)!));
        continue;
      }
      if (low.get(node) === index.get(node)) {
        const component: string[] = [];
        for (;;) {
          const member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
          if (member === node) break;
        }
        if (component.length > 1) component.forEach((id) => cyclic.add(id));
      }
      if (work.length > 0) {
        const parent = work[work.length - 1]![0];
        low.set(parent, Math.min(low.get(parent)!, low.get(node)!));
      }
    }
  }
  return cyclic;
}

const V107: Rule = {
  code: "SF-V107",
  severity: "error",
  check: (model) => {
    const cyclic = cyclicRows(model);
    const hits: RuleHit[] = [];
    for (const { table, tableId, rows } of tableRows(model)) {
      if (!table) continue;
      for (const row of rows) {
        if (cyclic.has(row.id))
          hits.push(hit(tableId, row, "Rows reference each other in a cycle."));
      }
    }
    return hits;
  },
};

const V108: Rule = {
  code: "SF-V108",
  severity: "error",
  check: (model) => {
    const hits: RuleHit[] = [];
    for (const { table, tableId, rows } of tableRows(model)) {
      if (!table) {
        for (const row of rows) hits.push(hit(tableId, row, `No table ${tableId} in the schema.`));
        continue;
      }
      const known = new Set(table.columns.map((c) => c.id));
      for (const row of rows) {
        for (const columnId of Object.keys(row.values)) {
          if (!known.has(columnId)) {
            hits.push(hit(tableId, row, `No column ${columnId} in this table.`, columnId));
          }
        }
      }
    }
    return hits;
  },
};

export const DATA_RULES: readonly Rule[] = [
  V100,
  valueRule(INVALID),
  valueRule(TOO_LONG),
  valueRule(OUT_OF_PRECISION),
  duplicates("SF-V104"),
  duplicates("SF-V105"),
  V106,
  V107,
  V108,
];
