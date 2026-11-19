/**
 * Short phrases for the undo history (feature 006; FR-013, data-model §1): "rename table customer",
 * "add column order.total". The phrase is announced after an undo or redo ("Undid: …").
 *
 * Commands carry no arguments we can read back, so the object is found by comparing the model
 * before and after the change; models share unchanged parts, so the changed table is the one that
 * is no longer the same object.
 */
import type { Command } from "@/domain/commands/core";
import type { Column, Model, Table } from "@/domain/model";

const VERBS: Record<string, string> = {
  "table.create": "add table",
  "table.rename": "rename table",
  "table.delete": "delete table",
  "table.move": "move table",
  "layout.auto": "auto-layout",
  "column.add": "add column",
  "column.rename": "rename column",
  "column.edit": "edit column",
  "column.identity": "change identity of column",
  "column.reorder": "move column",
  "column.delete": "delete column",
  "pk.set": "set primary key of",
  "pk.rename": "rename primary key of",
  "unique.add": "add unique constraint on",
  "unique.edit": "edit unique constraint on",
  "unique.delete": "delete unique constraint on",
  "index.add": "add index on",
  "index.edit": "edit index on",
  "index.delete": "delete index on",
  "fk.create": "add relationship",
  "fk.edit": "edit relationship",
  "fk.delete": "delete relationship",
};

/** Command types the history knows a phrase for (every model-changing command). */
export const LABELLED_COMMAND_TYPES: readonly string[] = Object.keys(VERBS);

/** The table that changed: added, removed or replaced (new version when it exists in `after`). */
function changedTable(before: Model, after: Model): Table | undefined {
  const old = new Map(before.schema.tables.map((t) => [t.id, t]));
  const added = after.schema.tables.find((t) => old.get(t.id) !== t);
  if (added) return added;
  const now = new Set(after.schema.tables.map((t) => t.id));
  return before.schema.tables.find((t) => !now.has(t.id));
}

function changedColumn(before: Table | undefined, after: Table | undefined): Column | undefined {
  if (!before || !after) return undefined;
  const old = new Map(before.columns.map((c) => [c.id, c]));
  const changed = after.columns.find((c) => old.get(c.id) !== c);
  if (changed) return changed;
  const now = new Set(after.columns.map((c) => c.id));
  const removed = before.columns.find((c) => !now.has(c.id));
  // Reordered: the first column whose position changed (the one moved up, for a swap).
  return removed ?? after.columns.find((c, i) => before.columns[i]?.id !== c.id);
}

function movedTable(before: Model, after: Model): Table | undefined {
  const id = Object.keys(after.layout.tables).find(
    (key) => after.layout.tables[key] !== before.layout.tables[key],
  );
  return after.schema.tables.find((t) => t.id === id);
}

function relationship(before: Model, after: Model): string | undefined {
  const old = new Map(before.schema.foreignKeys.map((fk) => [fk.id, fk]));
  const fk =
    after.schema.foreignKeys.find((f) => old.get(f.id) !== f) ??
    before.schema.foreignKeys.find((f) => !after.schema.foreignKeys.some((a) => a.id === f.id));
  if (!fk) return undefined;
  const name = (id: string) =>
    (after.schema.tables.find((t) => t.id === id) ?? before.schema.tables.find((t) => t.id === id))
      ?.name ?? "?";
  return `${name(fk.childTableId)} → ${name(fk.parentTableId)}`;
}

/** The phrase for a committed change, e.g. "rename table customer". */
export function historyLabel(command: Command, before: Model, after: Model): string {
  const verb = VERBS[command.type];
  if (!verb) return "change";
  if (command.type === "layout.auto") return verb;
  if (command.type.startsWith("fk.")) {
    const what = relationship(before, after);
    return what ? `${verb} ${what}` : verb;
  }
  if (command.type === "table.move") {
    const table = movedTable(before, after);
    return table ? `${verb} ${table.name}` : verb;
  }
  const table = changedTable(before, after);
  if (!table) return verb;
  if (command.type.startsWith("column.")) {
    const oldTable = before.schema.tables.find((t) => t.id === table.id);
    const newTable = after.schema.tables.find((t) => t.id === table.id);
    const column = changedColumn(oldTable, newTable);
    return column ? `${verb} ${table.name}.${column.name}` : `${verb} in ${table.name}`;
  }
  return `${verb} ${table.name}`;
}
