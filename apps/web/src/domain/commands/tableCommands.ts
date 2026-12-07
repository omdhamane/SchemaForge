/** Table commands (T042, FR-010–FR-013). */
import { withoutTableData } from "./dataCommands";
import { defineCommand } from "./core";
import { NAME_IN_USE, nextDefaultName, ok, reject, sameName } from "./helpers";
import { findFreePosition } from "../layout/placement";
import { findTable, type ForeignKey, type Model, type Table } from "../model";

/** Creates a table with a default unique name (`table_N`) on a free grid position (FR-012). */
export function createTable(options: { name?: string } = {}) {
  return defineCommand("table.create", (model, { ids }) => {
    const names = model.schema.tables.map((t) => t.name);
    const name = options.name ?? nextDefaultName("table_", names);
    if (names.some((existing) => sameName(existing, name))) return reject(NAME_IN_USE);
    const table: Table = {
      id: ids.newId("tbl"),
      name,
      columns: [],
      primaryKey: null,
      uniqueConstraints: [],
      indexes: [],
    };
    const position = findFreePosition(model, table);
    return ok({
      ...model,
      schema: { ...model.schema, tables: [...model.schema.tables, table] },
      layout: { ...model.layout, tables: { ...model.layout.tables, [table.id]: position } },
    });
  });
}

/** Renames a table. Names are unique case-insensitively (FR-011); the ID never changes. */
export function renameTable(tableId: string, name: string) {
  return defineCommand("table.rename", (model) => {
    const table = findTable(model, tableId);
    if (!table) return reject("Table not found");
    if (table.name === name) return ok(model);
    if (model.schema.tables.some((t) => t.id !== tableId && sameName(t.name, name))) {
      return reject(NAME_IN_USE);
    }
    return ok({
      ...model,
      schema: {
        ...model.schema,
        tables: model.schema.tables.map((t) => (t.id === tableId ? { ...t, name } : t)),
      },
    });
  });
}

export interface TableDeleteImpact {
  table: Table;
  /** Foreign keys where the table is child or parent; they are removed with it. */
  foreignKeys: ForeignKey[];
  /** True if the table has columns or relationships (FR-013). */
  needsConfirmation: boolean;
}

/** What deleting a table would remove, for the confirmation dialog (FR-013). */
export function deleteTableImpact(model: Model, tableId: string): TableDeleteImpact | undefined {
  const table = findTable(model, tableId);
  if (!table) return undefined;
  const foreignKeys = model.schema.foreignKeys.filter(
    (fk) => fk.childTableId === tableId || fk.parentTableId === tableId,
  );
  return {
    table,
    foreignKeys,
    needsConfirmation: table.columns.length > 0 || foreignKeys.length > 0,
  };
}

/** Deletes a table with its columns, keys, indexes, foreign keys, and layout entry (FR-013). */
export function deleteTable(tableId: string) {
  return defineCommand("table.delete", (model) => {
    if (!findTable(model, tableId)) return reject("Table not found");
    const { [tableId]: _removed, ...positions } = model.layout.tables;
    // Feature 010 (FR-003): its rows go with it, in the same undo step.
    return ok({
      ...withoutTableData(model, tableId),
      schema: {
        tables: model.schema.tables.filter((t) => t.id !== tableId),
        foreignKeys: model.schema.foreignKeys.filter(
          (fk) => fk.childTableId !== tableId && fk.parentTableId !== tableId,
        ),
      },
      layout: { ...model.layout, tables: positions },
    });
  });
}
