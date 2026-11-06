/** Shared helpers for model commands: immutable table updates and name rules. */
import type { CommandOutcome } from "./core";
import type { Model, Table } from "../model";
import { isBlankAscii } from "../text";

export const ok = (model: Model): CommandOutcome => ({ ok: true, model });
export const reject = (reason: string): CommandOutcome => ({ ok: false, reason });

/** Unicode default lowercase, no locale, no trimming (contracts/naming.md). */
export const lower = (name: string): string => name.toLowerCase();
export const sameName = (a: string, b: string): boolean => lower(a) === lower(b);

/** Optional constraint/index names: blank means "use the derived name" (null). */
export function normalizeOptionalName(name: string | null | undefined): string | null {
  if (name === null || name === undefined) return null;
  return isBlankAscii(name) ? null : name;
}

/** Returns a model with one table replaced, or undefined if the table does not exist. */
export function updateTable(
  model: Model,
  tableId: string,
  update: (table: Table) => Table,
): Model | undefined {
  const index = model.schema.tables.findIndex((t) => t.id === tableId);
  const table = model.schema.tables[index];
  if (!table) return undefined;
  const tables = [...model.schema.tables];
  tables[index] = update(table);
  return { ...model, schema: { ...model.schema, tables } };
}

/** Smallest `<prefix>N` (N ≥ 1) not used by any of `names`, compared case-insensitively. */
export function nextDefaultName(prefix: string, names: readonly string[]): string {
  const used = new Set(names.map(lower));
  for (let n = 1; ; n++) {
    const candidate = `${prefix}${n}`;
    if (!used.has(lower(candidate))) return candidate;
  }
}

export const NAME_IN_USE = "Name already in use";
