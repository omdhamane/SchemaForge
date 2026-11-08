/**
 * Unique keys of a table: its primary key, unique constraints, and unique indexes. Used for
 * foreign-key targets (FR-040, SF-V061) and derived cardinality (FR-051). Matching is by column
 * set, order-insensitive, as in PostgreSQL.
 */
import type { Table } from "./model";

export interface UniqueKey {
  kind: "primaryKey" | "uniqueConstraint" | "index";
  id: string;
  name: string | null;
  columnIds: readonly string[];
}

export function uniqueKeys(table: Table): UniqueKey[] {
  const keys: UniqueKey[] = [];
  if (table.primaryKey) keys.push({ kind: "primaryKey", ...table.primaryKey });
  for (const uq of table.uniqueConstraints) keys.push({ kind: "uniqueConstraint", ...uq });
  for (const idx of table.indexes) {
    if (idx.unique)
      keys.push({ kind: "index", id: idx.id, name: idx.name, columnIds: idx.columnIds });
  }
  return keys;
}

/** True if both lists contain exactly the same columns, ignoring order. */
export function sameColumnSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return set.size === a.length && b.every((id) => set.has(id));
}

/** The unique key whose column set equals `columnIds`, if any. */
export function findUniqueKey(table: Table, columnIds: readonly string[]): UniqueKey | undefined {
  return uniqueKeys(table).find((key) => sameColumnSet(key.columnIds, columnIds));
}
