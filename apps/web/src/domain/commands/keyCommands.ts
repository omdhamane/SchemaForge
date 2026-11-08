/** Primary key, unique constraint, and index commands (T044, FR-030–FR-036). */
import { defineCommand, type CommandOutcome } from "./core";
import { normalizeOptionalName, ok, reject, updateTable } from "./helpers";
import { findTable, type Index, type Model, type Table, type UniqueConstraint } from "../model";

type ColumnIdList = [string, ...string[]];

/** Checks an ordered column list for a table: no duplicates, all columns belong to the table. */
function checkColumns(table: Table, columnIds: readonly string[]): string | null {
  if (new Set(columnIds).size !== columnIds.length) return "A column cannot appear more than once";
  const own = new Set(table.columns.map((c) => c.id));
  if (columnIds.some((id) => !own.has(id))) return "Column is not in table";
  return null;
}

function nonEmpty(columnIds: readonly string[]): ColumnIdList | null {
  const [first, ...rest] = columnIds;
  return first === undefined ? null : [first, ...rest];
}

function withTable(
  model: Model,
  tableId: string,
  change: (table: Table) => Table | string,
): CommandOutcome {
  const table = findTable(model, tableId);
  if (!table) return reject("Table not found");
  const result = change(table);
  if (typeof result === "string") return reject(result);
  return result === table ? ok(model) : ok(updateTable(model, tableId, () => result) ?? model);
}

/** Owning table of a unique constraint or index. */
function tableOf(model: Model, elementId: string, kind: "uniqueConstraints" | "indexes") {
  return model.schema.tables.find((t) =>
    (t[kind] as Array<{ id: string }>).some((e) => e.id === elementId),
  );
}

/**
 * Sets the primary key's ordered columns (FR-030) and makes them NOT NULL (FR-031). An empty list
 * removes the primary key. The key's ID and name survive edits.
 */
export function setPrimaryKey(tableId: string, columnIds: readonly string[]) {
  return defineCommand("pk.set", (model, { ids }) =>
    withTable(model, tableId, (table) => {
      const problem = checkColumns(table, columnIds);
      if (problem) return problem;
      const list = nonEmpty(columnIds);
      if (!list) return table.primaryKey ? { ...table, primaryKey: null } : table;
      const keyed = new Set(list);
      return {
        ...table,
        primaryKey: {
          id: table.primaryKey?.id ?? ids.newId("pk"),
          name: table.primaryKey?.name ?? null,
          columnIds: list,
        },
        columns: table.columns.map((c) =>
          keyed.has(c.id) && c.nullable ? { ...c, nullable: false } : c,
        ),
      };
    }),
  );
}

/** Names the primary key; blank means "use the derived name" (FR-033). */
export function renamePrimaryKey(tableId: string, name: string | null) {
  return defineCommand("pk.rename", (model) =>
    withTable(model, tableId, (table) => {
      if (!table.primaryKey) return "Table has no primary key";
      const normalized = normalizeOptionalName(name);
      return normalized === table.primaryKey.name
        ? table
        : { ...table, primaryKey: { ...table.primaryKey, name: normalized } };
    }),
  );
}

/** Adds a unique constraint over ordered columns (FR-032). */
export function addUniqueConstraint(
  tableId: string,
  columnIds: readonly string[],
  name?: string | null,
) {
  return defineCommand("unique.add", (model, { ids }) =>
    withTable(model, tableId, (table) => {
      const list = nonEmpty(columnIds);
      if (!list) return "A unique constraint needs at least one column";
      const problem = checkColumns(table, list);
      if (problem) return problem;
      const uq: UniqueConstraint = {
        id: ids.newId("uq"),
        name: normalizeOptionalName(name),
        columnIds: list,
      };
      return { ...table, uniqueConstraints: [...table.uniqueConstraints, uq] };
    }),
  );
}

export function updateUniqueConstraint(
  uniqueConstraintId: string,
  patch: { columnIds?: readonly string[]; name?: string | null },
) {
  return defineCommand("unique.edit", (model) => {
    const table = tableOf(model, uniqueConstraintId, "uniqueConstraints");
    if (!table) return reject("Unique constraint not found");
    return withTable(model, table.id, (t) => {
      const current = t.uniqueConstraints.find(
        (u) => u.id === uniqueConstraintId,
      ) as UniqueConstraint;
      let columnIds = current.columnIds;
      if (patch.columnIds) {
        const list = nonEmpty(patch.columnIds);
        if (!list) return "A unique constraint needs at least one column";
        const problem = checkColumns(t, list);
        if (problem) return problem;
        columnIds = list;
      }
      const name = "name" in patch ? normalizeOptionalName(patch.name) : current.name;
      const next = { ...current, columnIds, name };
      return {
        ...t,
        uniqueConstraints: t.uniqueConstraints.map((u) => (u.id === uniqueConstraintId ? next : u)),
      };
    });
  });
}

export function deleteUniqueConstraint(uniqueConstraintId: string) {
  return defineCommand("unique.delete", (model) => {
    const table = tableOf(model, uniqueConstraintId, "uniqueConstraints");
    if (!table) return reject("Unique constraint not found");
    return withTable(model, table.id, (t) => ({
      ...t,
      uniqueConstraints: t.uniqueConstraints.filter((u) => u.id !== uniqueConstraintId),
    }));
  });
}

/** Adds a B-tree index over ordered columns, optionally unique (FR-034, FR-035). */
export function addIndex(
  tableId: string,
  columnIds: readonly string[],
  options: { unique?: boolean; name?: string | null } = {},
) {
  return defineCommand("index.add", (model, { ids }) =>
    withTable(model, tableId, (table) => {
      const list = nonEmpty(columnIds);
      if (!list) return "An index needs at least one column";
      const problem = checkColumns(table, list);
      if (problem) return problem;
      const index: Index = {
        id: ids.newId("idx"),
        name: normalizeOptionalName(options.name),
        columnIds: list,
        unique: options.unique ?? false,
      };
      return { ...table, indexes: [...table.indexes, index] };
    }),
  );
}

export function updateIndex(
  indexId: string,
  patch: { columnIds?: readonly string[]; unique?: boolean; name?: string | null },
) {
  return defineCommand("index.edit", (model) => {
    const table = tableOf(model, indexId, "indexes");
    if (!table) return reject("Index not found");
    return withTable(model, table.id, (t) => {
      const current = t.indexes.find((i) => i.id === indexId) as Index;
      let columnIds = current.columnIds;
      if (patch.columnIds) {
        const list = nonEmpty(patch.columnIds);
        if (!list) return "An index needs at least one column";
        const problem = checkColumns(t, list);
        if (problem) return problem;
        columnIds = list;
      }
      const next: Index = {
        ...current,
        columnIds,
        unique: patch.unique ?? current.unique,
        name: "name" in patch ? normalizeOptionalName(patch.name) : current.name,
      };
      return { ...t, indexes: t.indexes.map((i) => (i.id === indexId ? next : i)) };
    });
  });
}

export function deleteIndex(indexId: string) {
  return defineCommand("index.delete", (model) => {
    const table = tableOf(model, indexId, "indexes");
    if (!table) return reject("Index not found");
    return withTable(model, table.id, (t) => ({
      ...t,
      indexes: t.indexes.filter((i) => i.id !== indexId),
    }));
  });
}
