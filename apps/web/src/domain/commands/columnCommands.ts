/** Column commands (T043, FR-020–FR-023, Edge Cases). */
import { withoutColumnData } from "./dataCommands";
import { defineCommand } from "./core";
import { NAME_IN_USE, nextDefaultName, ok, reject, sameName, updateTable } from "./helpers";
import { acceptsLength, acceptsPrecisionScale, isIntegerType, type DataType } from "../dataTypes";
import {
  findColumn,
  type Column,
  type ForeignKey,
  type Index,
  type Model,
  type Table,
  type UniqueConstraint,
} from "../model";

const COLUMN_NOT_FOUND = "Column not found";

export interface NewColumn {
  name?: string;
  dataType?: DataType;
  /** Insert after this column (feature 006, FR-018); at the end if absent or not in the table. */
  after?: string;
}

/** Adds a column at the end (or after `init.after`). Defaults: name `column_N`, type `text`, nullable (FR-020). */
export function addColumn(tableId: string, init: NewColumn = {}) {
  return defineCommand("column.add", (model, { ids }) => {
    let rejected: string | null = null;
    const next = updateTable(model, tableId, (table) => {
      const names = table.columns.map((c) => c.name);
      const name = init.name ?? nextDefaultName("column_", names);
      if (names.some((n) => sameName(n, name))) {
        rejected = NAME_IN_USE;
        return table;
      }
      const column: Column = {
        id: ids.newId("col"),
        name,
        dataType: init.dataType ?? "text",
        length: null,
        precision: null,
        scale: null,
        nullable: true,
        default: null,
        identity: false,
      };
      const at = init.after ? table.columns.findIndex((c) => c.id === init.after) : -1;
      const columns =
        at === -1
          ? [...table.columns, column]
          : [...table.columns.slice(0, at + 1), column, ...table.columns.slice(at + 1)];
      return { ...table, columns };
    });
    if (!next) return reject("Table not found");
    return rejected ? reject(rejected) : ok(next);
  });
}

function replaceColumn(model: Model, table: Table, column: Column): Model {
  return (
    updateTable(model, table.id, (t) => ({
      ...t,
      columns: t.columns.map((c) => (c.id === column.id ? column : c)),
    })) ?? model
  );
}

/** Renames a column; names are unique within the table, case-insensitively (FR-021). */
export function renameColumn(columnId: string, name: string) {
  return defineCommand("column.rename", (model) => {
    const found = findColumn(model, columnId);
    if (!found) return reject(COLUMN_NOT_FOUND);
    if (found.column.name === name) return ok(model);
    if (found.table.columns.some((c) => c.id !== columnId && sameName(c.name, name))) {
      return reject(NAME_IN_USE);
    }
    return ok(replaceColumn(model, found.table, { ...found.column, name }));
  });
}

/** Moves a column one position up (-1) or down (+1); a no-op at either end (FR-020). */
export function moveColumn(columnId: string, direction: -1 | 1) {
  return defineCommand("column.reorder", (model) => {
    const found = findColumn(model, columnId);
    if (!found) return reject(COLUMN_NOT_FOUND);
    const target = found.index + direction;
    if (target < 0 || target >= found.table.columns.length) return ok(model);
    const columns = [...found.table.columns];
    [columns[found.index], columns[target]] = [columns[target] as Column, found.column];
    return ok(updateTable(model, found.table.id, (t) => ({ ...t, columns })) ?? model);
  });
}

export type ColumnPatch = Partial<
  Pick<Column, "dataType" | "length" | "precision" | "scale" | "nullable" | "default">
>;

const inPrimaryKey = (table: Table, columnId: string) =>
  table.primaryKey?.columnIds.includes(columnId) ?? false;

/**
 * Updates column properties (FR-021, FR-022). Changing the type clears a length or
 * precision/scale the new type does not accept, and turns identity off for non-integer types.
 * Primary-key and identity columns cannot be made nullable; identity columns cannot have a default.
 */
export function updateColumn(columnId: string, patch: ColumnPatch) {
  return defineCommand("column.edit", (model) => {
    const found = findColumn(model, columnId);
    if (!found) return reject(COLUMN_NOT_FOUND);
    const next: Column = { ...found.column, ...patch };

    if (patch.nullable === true && inPrimaryKey(found.table, columnId)) {
      return reject("Primary key columns are always NOT NULL");
    }
    if (patch.nullable === true && next.identity) {
      return reject("Identity columns are always NOT NULL");
    }
    if (patch.default != null && next.identity) {
      return reject("Identity columns cannot have a default");
    }
    if (patch.dataType && patch.dataType !== found.column.dataType) {
      if (!acceptsLength(next.dataType)) next.length = null;
      if (!acceptsPrecisionScale(next.dataType)) {
        next.precision = null;
        next.scale = null;
      }
      if (!isIntegerType(next.dataType)) next.identity = false;
    }
    const unchanged = (Object.keys(next) as Array<keyof Column>).every(
      (key) => next[key] === found.column[key],
    );
    return unchanged ? ok(model) : ok(replaceColumn(model, found.table, next));
  });
}

/**
 * Turns identity on or off (FR-023). Only integer types may be identity columns; turning it on
 * clears the default and makes the column NOT NULL.
 */
export function setIdentity(columnId: string, identity: boolean) {
  return defineCommand("column.identity", (model) => {
    const found = findColumn(model, columnId);
    if (!found) return reject(COLUMN_NOT_FOUND);
    if (found.column.identity === identity) return ok(model);
    if (identity && !isIntegerType(found.column.dataType)) {
      return reject("Identity is only allowed on integer types (smallint, integer, bigint)");
    }
    const column: Column = identity
      ? { ...found.column, identity: true, default: null, nullable: false }
      : { ...found.column, identity: false };
    return ok(replaceColumn(model, found.table, column));
  });
}

export interface ColumnDeleteImpact {
  table: Table;
  column: Column;
  /** What happens to the table's primary key. */
  primaryKey: "dropped" | "shrunk" | null;
  droppedUniqueConstraints: UniqueConstraint[];
  shrunkUniqueConstraints: UniqueConstraint[];
  droppedIndexes: Index[];
  shrunkIndexes: Index[];
  /** Foreign keys using the column as child or parent column; they are removed. */
  foreignKeys: ForeignKey[];
  /** True if anything besides the column itself is affected (Edge Cases). */
  needsConfirmation: boolean;
}

/** What deleting a column would change, for the confirmation dialog (Edge Cases, FR-037). */
export function deleteColumnImpact(model: Model, columnId: string): ColumnDeleteImpact | undefined {
  const found = findColumn(model, columnId);
  if (!found) return undefined;
  const { table, column } = found;
  const uses = (ids: readonly string[]) => ids.includes(columnId);
  const onlyThis = (ids: readonly string[]) => ids.every((id) => id === columnId);

  const pk = table.primaryKey;
  const primaryKey =
    pk && uses(pk.columnIds) ? (onlyThis(pk.columnIds) ? "dropped" : "shrunk") : null;
  const uqs = table.uniqueConstraints.filter((u) => uses(u.columnIds));
  const idxs = table.indexes.filter((i) => uses(i.columnIds));
  const foreignKeys = model.schema.foreignKeys.filter(
    (fk) => uses(fk.childColumnIds) || uses(fk.parentColumnIds),
  );
  const impact: ColumnDeleteImpact = {
    table,
    column,
    primaryKey,
    droppedUniqueConstraints: uqs.filter((u) => onlyThis(u.columnIds)),
    shrunkUniqueConstraints: uqs.filter((u) => !onlyThis(u.columnIds)),
    droppedIndexes: idxs.filter((i) => onlyThis(i.columnIds)),
    shrunkIndexes: idxs.filter((i) => !onlyThis(i.columnIds)),
    foreignKeys,
    needsConfirmation: false,
  };
  impact.needsConfirmation =
    primaryKey !== null || uqs.length > 0 || idxs.length > 0 || foreignKeys.length > 0;
  return impact;
}

/** Removes `columnId` from a non-empty column list; returns null if the list would be empty. */
function without<T extends { columnIds: [string, ...string[]] }>(
  element: T,
  columnId: string,
): T | null {
  const [first, ...rest] = element.columnIds.filter((id) => id !== columnId);
  return first === undefined ? null : { ...element, columnIds: [first, ...rest] };
}

/**
 * Deletes a column, removes it from the primary key, unique constraints, and indexes (dropping
 * any that become empty), and removes foreign keys that use it (Edge Cases, FR-037).
 */
export function deleteColumn(columnId: string) {
  return defineCommand("column.delete", (model) => {
    const found = findColumn(model, columnId);
    if (!found) return reject(COLUMN_NOT_FOUND);
    const next = updateTable(model, found.table.id, (t) => ({
      ...t,
      columns: t.columns.filter((c) => c.id !== columnId),
      primaryKey: t.primaryKey ? without(t.primaryKey, columnId) : null,
      uniqueConstraints: t.uniqueConstraints.flatMap((u) => without(u, columnId) ?? []),
      indexes: t.indexes.flatMap((i) => without(i, columnId) ?? []),
    }));
    if (!next) return reject(COLUMN_NOT_FOUND);
    // Feature 010 (FR-003): its values go with it, in the same undo step.
    const withoutData = withoutColumnData(next, found.table.id, columnId);
    return ok({
      ...withoutData,
      schema: {
        ...withoutData.schema,
        foreignKeys: withoutData.schema.foreignKeys.filter(
          (fk) => !fk.childColumnIds.includes(columnId) && !fk.parentColumnIds.includes(columnId),
        ),
      },
    });
  });
}
