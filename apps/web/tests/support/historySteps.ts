/**
 * One change of every model-changing command type, each built from the current model, for the
 * undo/redo tests (feature 006, T012 / T013). Starts from a model with `customer(id)` and
 * `order(id, customer_id)`, primary keys set.
 */
import type { Command } from "@/domain/commands/core";
import {
  addColumn,
  deleteColumn,
  moveColumn,
  renameColumn,
  setIdentity,
  updateColumn,
} from "@/domain/commands/columnCommands";
import { createForeignKey, deleteForeignKey, updateForeignKey } from "@/domain/commands/fkCommands";
import {
  addIndex,
  addUniqueConstraint,
  deleteIndex,
  deleteUniqueConstraint,
  renamePrimaryKey,
  setPrimaryKey,
  updateIndex,
  updateUniqueConstraint,
} from "@/domain/commands/keyCommands";
import { autoLayoutApply, moveTable } from "@/domain/commands/layoutCommands";
import { createTable, deleteTable, renameTable } from "@/domain/commands/tableCommands";
import type { Model } from "@/domain/model";
import { applyOk, columnId, tableNamed, testContext } from "./domain";
import { emptyModel } from "@/domain/model";

export function startModel(): Model {
  const ctx = testContext(11);
  let model = emptyModel();
  model = applyOk(model, createTable({ name: "customer" }), ctx);
  model = applyOk(
    model,
    addColumn(tableNamed(model, "customer").id, { name: "id", dataType: "integer" }),
    ctx,
  );
  model = applyOk(
    model,
    setPrimaryKey(tableNamed(model, "customer").id, [
      columnId(tableNamed(model, "customer"), "id"),
    ]),
    ctx,
  );
  model = applyOk(model, createTable({ name: "order" }), ctx);
  const order = () => tableNamed(model, "order");
  model = applyOk(model, addColumn(order().id, { name: "id", dataType: "integer" }), ctx);
  model = applyOk(model, addColumn(order().id, { name: "customer_id", dataType: "integer" }), ctx);
  model = applyOk(model, setPrimaryKey(order().id, [columnId(order(), "id")]), ctx);
  return model;
}

export interface Step {
  type: string;
  /** The expected label (FR-013). */
  label: string;
  build(model: Model): Command;
}

const t = (model: Model, name: string) => tableNamed(model, name);
const c = (model: Model, table: string, column: string) => columnId(t(model, table), column);

export const STEPS: Step[] = [
  {
    type: "table.create",
    label: "add table product",
    build: () => createTable({ name: "product" }),
  },
  {
    type: "table.rename",
    label: "rename table item",
    build: (m) => renameTable(t(m, "product").id, "item"),
  },
  {
    type: "column.add",
    label: "add column item.sku",
    build: (m) => addColumn(t(m, "item").id, { name: "sku" }),
  },
  {
    type: "column.rename",
    label: "rename column item.code",
    build: (m) => renameColumn(c(m, "item", "sku"), "code"),
  },
  {
    type: "column.edit",
    label: "edit column item.code",
    build: (m) => updateColumn(c(m, "item", "code"), { nullable: false }),
  },
  {
    type: "column.add",
    label: "add column item.id",
    build: (m) => addColumn(t(m, "item").id, { name: "id", dataType: "integer" }),
  },
  {
    type: "column.identity",
    label: "change identity of column item.id",
    build: (m) => setIdentity(c(m, "item", "id"), true),
  },
  {
    type: "column.reorder",
    label: "move column item.id",
    build: (m) => moveColumn(c(m, "item", "id"), -1),
  },
  {
    type: "pk.set",
    label: "set primary key of item",
    build: (m) => setPrimaryKey(t(m, "item").id, [c(m, "item", "id")]),
  },
  {
    type: "pk.rename",
    label: "rename primary key of item",
    build: (m) => renamePrimaryKey(t(m, "item").id, "pk_item"),
  },
  {
    type: "unique.add",
    label: "add unique constraint on item",
    build: (m) => addUniqueConstraint(t(m, "item").id, [c(m, "item", "code")]),
  },
  {
    type: "unique.edit",
    label: "edit unique constraint on item",
    build: (m) =>
      updateUniqueConstraint(t(m, "item").uniqueConstraints[0]!.id, { name: "uq_code" }),
  },
  {
    type: "unique.delete",
    label: "delete unique constraint on item",
    build: (m) => deleteUniqueConstraint(t(m, "item").uniqueConstraints[0]!.id),
  },
  {
    type: "index.add",
    label: "add index on item",
    build: (m) => addIndex(t(m, "item").id, [c(m, "item", "code")]),
  },
  {
    type: "index.edit",
    label: "edit index on item",
    build: (m) => updateIndex(t(m, "item").indexes[0]!.id, { unique: true }),
  },
  {
    type: "index.delete",
    label: "delete index on item",
    build: (m) => deleteIndex(t(m, "item").indexes[0]!.id),
  },
  {
    type: "fk.create",
    label: "add relationship order → customer",
    build: (m) =>
      createForeignKey({
        childTableId: t(m, "order").id,
        childColumnIds: [c(m, "order", "customer_id")],
        parentTableId: t(m, "customer").id,
        parentColumnIds: [c(m, "customer", "id")],
      }),
  },
  {
    type: "fk.edit",
    label: "edit relationship order → customer",
    build: (m) => updateForeignKey(m.schema.foreignKeys[0]!.id, { onDelete: "CASCADE" }),
  },
  {
    type: "fk.delete",
    label: "delete relationship order → customer",
    build: (m) => deleteForeignKey(m.schema.foreignKeys[0]!.id),
  },
  {
    type: "table.move",
    label: "move table item",
    build: (m) => moveTable(t(m, "item").id, { x: 480, y: 320 }),
  },
  {
    type: "layout.auto",
    label: "auto-layout",
    build: (m) =>
      autoLayoutApply(
        Object.fromEntries(m.schema.tables.map((table, i) => [table.id, { x: i * 400, y: 40 }])),
      ),
  },
  {
    type: "column.delete",
    label: "delete column item.code",
    build: (m) => deleteColumn(c(m, "item", "code")),
  },
  { type: "table.delete", label: "delete table item", build: (m) => deleteTable(t(m, "item").id) },
];
