/**
 * Human-readable location of a validation issue's target, e.g. `orders.customer_id` for a column
 * or `orders.orders_pkey` for a constraint (FR-070, T082).
 */
import { findTable, type Model, type Table } from "../model";
import { deriveNames } from "../naming";
import type { Issue, TargetKind } from "./engine";

const label = (name: string) => name || "(unnamed)";

/** The table that owns a table, column, key, index, or (as child) foreign key. */
export function findOwningTable(model: Model, kind: TargetKind, id: string): Table | undefined {
  if (kind === "table") return findTable(model, id);
  if (kind === "foreignKey") {
    const fk = model.schema.foreignKeys.find((f) => f.id === id);
    return fk ? findTable(model, fk.childTableId) : undefined;
  }
  return model.schema.tables.find((t) => {
    if (kind === "column") return t.columns.some((c) => c.id === id);
    if (kind === "primaryKey") return t.primaryKey?.id === id;
    if (kind === "uniqueConstraint") return t.uniqueConstraints.some((u) => u.id === id);
    return t.indexes.some((i) => i.id === id);
  });
}

export function issueTargetPath(model: Model, issue: Issue): string {
  const table =
    (issue.tableId && findTable(model, issue.tableId)) ||
    findOwningTable(model, issue.targetKind, issue.targetId);
  const tableName = table ? label(table.name) : "(missing table)";
  if (issue.targetKind === "table") return tableName;
  if (issue.targetKind === "column") {
    const column = table?.columns.find((c) => c.id === issue.targetId);
    return `${tableName}.${column ? label(column.name) : issue.targetId}`;
  }
  const names = deriveNames(model);
  const element =
    issue.targetKind === "primaryKey"
      ? table?.primaryKey
      : issue.targetKind === "uniqueConstraint"
        ? table?.uniqueConstraints.find((u) => u.id === issue.targetId)
        : issue.targetKind === "index"
          ? table?.indexes.find((i) => i.id === issue.targetId)
          : model.schema.foreignKeys.find((f) => f.id === issue.targetId);
  const name = element ? (element.name ?? names.get(element.id) ?? element.id) : issue.targetId;
  return `${tableName}.${name}`;
}
