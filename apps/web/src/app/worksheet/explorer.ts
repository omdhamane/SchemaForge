/**
 * The worksheet's object explorer model (feature 019; FR-004). Names and types come from the
 * worksheet session (what the sandbox database really has); primary and foreign keys come from the
 * loaded revision's document, matched by table and column name. Search keeps a table when its name
 * matches (with all its columns) or when any of its columns match (with just those).
 */
import type { Model } from "@/domain/model";
import type { WorksheetTable } from "./worksheetApi";

export interface ExplorerColumn {
  name: string;
  type: string;
  primaryKey: boolean;
  /** The referenced table, when the column is part of a foreign key. */
  references: string | null;
}

export interface ExplorerTable {
  name: string;
  columns: ExplorerColumn[];
}

export function buildExplorer(
  tables: readonly WorksheetTable[],
  model: Model | null,
): ExplorerTable[] {
  const byName = new Map((model?.schema.tables ?? []).map((t) => [t.name, t]));
  const tableName = new Map((model?.schema.tables ?? []).map((t) => [t.id, t.name]));
  return tables.map((table) => {
    const source = byName.get(table.name);
    const nameOf = new Map((source?.columns ?? []).map((c) => [c.id, c.name]));
    const pk = new Set((source?.primaryKey?.columnIds ?? []).map((id) => nameOf.get(id)));
    const fk = new Map<string, string>();
    for (const key of model?.schema.foreignKeys ?? []) {
      if (!source || key.childTableId !== source.id) continue;
      const parent = tableName.get(key.parentTableId) ?? "";
      for (const id of key.childColumnIds) {
        const name = nameOf.get(id);
        if (name && !fk.has(name)) fk.set(name, parent);
      }
    }
    return {
      name: table.name,
      columns: table.columns.map((c) => ({
        name: c.name,
        type: c.type,
        primaryKey: pk.has(c.name),
        references: fk.get(c.name) ?? null,
      })),
    };
  });
}

export function filterExplorer(tables: readonly ExplorerTable[], query: string): ExplorerTable[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...tables];
  const out: ExplorerTable[] = [];
  for (const table of tables) {
    if (table.name.toLowerCase().includes(q)) {
      out.push(table);
      continue;
    }
    const columns = table.columns.filter((c) => c.name.toLowerCase().includes(q));
    if (columns.length > 0) out.push({ ...table, columns });
  }
  return out;
}

/** Quotes an identifier only when it needs it (PostgreSQL folds unquoted names to lower case). */
export function quoteIdent(name: string): string {
  return /^[a-z_][a-z0-9_$]*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`;
}

export const selectFrom = (table: string) => `SELECT * FROM ${quoteIdent(table)} LIMIT 100;`;
