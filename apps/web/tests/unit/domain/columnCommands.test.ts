/** T035 — column commands (FR-020–FR-023, Edge Cases). */
import { describe, expect, it } from "vitest";
import {
  addColumn,
  deleteColumn,
  deleteColumnImpact,
  moveColumn,
  renameColumn,
  setIdentity,
  updateColumn,
} from "@/domain/commands/columnCommands";
import { addIndex, addUniqueConstraint, setPrimaryKey } from "@/domain/commands/keyCommands";
import { createTable } from "@/domain/commands/tableCommands";
import { emptyModel, findColumn, type Model } from "@/domain/model";
import {
  applyOk,
  applyRejected,
  columnId,
  lastTable,
  testContext,
  withForeignKey,
} from "../../support/domain";

function tableWith(names: string[]) {
  const ctx = testContext();
  let m = applyOk(emptyModel(), createTable({ name: "t" }), ctx);
  const tableId = lastTable(m).id;
  for (const name of names) m = applyOk(m, addColumn(tableId, { name }), ctx);
  return { m, ctx, tableId };
}

const names = (m: Model) => lastTable(m).columns.map((c) => c.name);
const col = (m: Model, name: string) => lastTable(m).columns.find((c) => c.name === name)!;

describe("addColumn", () => {
  it("adds a nullable text column named column_N by default (FR-020)", () => {
    const { m, tableId, ctx } = tableWith([]);
    const after = applyOk(applyOk(m, addColumn(tableId), ctx), addColumn(tableId), ctx);
    expect(lastTable(after).columns).toEqual([
      expect.objectContaining({
        name: "column_1",
        dataType: "text",
        nullable: true,
        identity: false,
        default: null,
      }),
      expect.objectContaining({ name: "column_2" }),
    ]);
    expect(lastTable(after).columns[0]?.id).toMatch(/^col_/);
  });

  it("accepts an initial name and type", () => {
    const { m, tableId, ctx } = tableWith([]);
    const after = applyOk(m, addColumn(tableId, { name: "id", dataType: "bigint" }), ctx);
    expect(col(after, "id")).toMatchObject({
      dataType: "bigint",
      length: null,
      precision: null,
      scale: null,
    });
  });
});

describe("renameColumn", () => {
  it("renames and keeps the ID", () => {
    const { m, ctx } = tableWith(["a"]);
    const id = col(m, "a").id;
    const after = applyOk(m, renameColumn(id, "b"), ctx);
    expect(col(after, "b").id).toBe(id);
  });

  it("rejects a name already used in the same table, in any case (FR-021)", () => {
    const { m, ctx } = tableWith(["price", "qty"]);
    expect(applyRejected(m, renameColumn(col(m, "qty").id, "PRICE"), ctx)).toMatch(
      /name already in use/i,
    );
  });
});

describe("moveColumn (reorder)", () => {
  it("moves a column up or down and stops at the ends (FR-020)", () => {
    const { m, ctx } = tableWith(["a", "b", "c"]);
    const up = applyOk(m, moveColumn(col(m, "c").id, -1), ctx);
    expect(names(up)).toEqual(["a", "c", "b"]);
    const down = applyOk(up, moveColumn(col(up, "a").id, 1), ctx);
    expect(names(down)).toEqual(["c", "a", "b"]);
    expect(applyOk(down, moveColumn(col(down, "c").id, -1), ctx)).toBe(down);
  });
});

describe("updateColumn", () => {
  it("sets type, length, precision/scale, nullable, and default (FR-021)", () => {
    const { m, ctx } = tableWith(["price"]);
    const id = col(m, "price").id;
    const after = applyOk(
      m,
      updateColumn(id, {
        dataType: "numeric",
        precision: 10,
        scale: 2,
        nullable: false,
        default: "0",
      }),
      ctx,
    );
    expect(col(after, "price")).toMatchObject({
      dataType: "numeric",
      precision: 10,
      scale: 2,
      nullable: false,
      default: "0",
    });
  });

  it("clears length/precision/scale that the new type does not accept (FR-022)", () => {
    const { m, ctx } = tableWith(["code"]);
    const id = col(m, "code").id;
    let after = applyOk(m, updateColumn(id, { dataType: "varchar", length: 20 }), ctx);
    after = applyOk(after, updateColumn(id, { dataType: "text" }), ctx);
    expect(col(after, "code")).toMatchObject({ length: null });
    after = applyOk(after, updateColumn(id, { dataType: "decimal", precision: 8, scale: 3 }), ctx);
    after = applyOk(after, updateColumn(id, { dataType: "numeric" }), ctx);
    expect(col(after, "code")).toMatchObject({ precision: 8, scale: 3 });
    after = applyOk(after, updateColumn(id, { dataType: "integer" }), ctx);
    expect(col(after, "code")).toMatchObject({ precision: null, scale: null });
  });

  it("turns identity off when the type changes to a non-integer type", () => {
    const { m, ctx } = tableWith(["id"]);
    const id = col(m, "id").id;
    let after = applyOk(m, updateColumn(id, { dataType: "integer" }), ctx);
    after = applyOk(after, setIdentity(id, true), ctx);
    after = applyOk(after, updateColumn(id, { dataType: "uuid" }), ctx);
    expect(col(after, "id").identity).toBe(false);
  });

  it("rejects making a primary-key or identity column nullable (FR-023, FR-031)", () => {
    const { m, ctx, tableId } = tableWith(["id", "n"]);
    let after = applyOk(m, setPrimaryKey(tableId, [col(m, "id").id]), ctx);
    expect(
      applyRejected(after, updateColumn(col(after, "id").id, { nullable: true }), ctx),
    ).toMatch(/primary key/i);
    after = applyOk(after, updateColumn(col(after, "n").id, { dataType: "bigint" }), ctx);
    after = applyOk(after, setIdentity(col(after, "n").id, true), ctx);
    expect(applyRejected(after, updateColumn(col(after, "n").id, { nullable: true }), ctx)).toMatch(
      /identity/i,
    );
  });

  it("rejects a default on an identity column (FR-023)", () => {
    const { m, ctx } = tableWith(["id"]);
    const id = col(m, "id").id;
    let after = applyOk(m, updateColumn(id, { dataType: "integer" }), ctx);
    after = applyOk(after, setIdentity(id, true), ctx);
    expect(applyRejected(after, updateColumn(id, { default: "1" }), ctx)).toMatch(/identity/i);
  });

  it("rejects unknown columns", () => {
    const { m, ctx } = tableWith([]);
    expect(applyRejected(m, updateColumn("col_missing", { nullable: false }), ctx)).toMatch(
      /not found/i,
    );
  });
});

describe("setIdentity", () => {
  it("is rejected on non-integer types (FR-023)", () => {
    const { m, ctx } = tableWith(["name"]);
    expect(applyRejected(m, setIdentity(col(m, "name").id, true), ctx)).toMatch(/integer/i);
  });

  it("on integer types sets identity, clears the default, and makes the column NOT NULL", () => {
    const { m, ctx } = tableWith(["id"]);
    const id = col(m, "id").id;
    let after = applyOk(m, updateColumn(id, { dataType: "bigint", default: "1" }), ctx);
    after = applyOk(after, setIdentity(id, true), ctx);
    expect(col(after, "id")).toMatchObject({ identity: true, default: null, nullable: false });
    after = applyOk(after, setIdentity(id, false), ctx);
    expect(col(after, "id")).toMatchObject({ identity: false, nullable: false });
  });
});

describe("deleteColumn and its cascade report (Edge Cases, FR-037)", () => {
  function keyed() {
    const { m: base, ctx, tableId } = tableWith(["a", "b", "c"]);
    let m = applyOk(base, setPrimaryKey(tableId, [col(base, "a").id, col(base, "b").id]), ctx);
    m = applyOk(m, addUniqueConstraint(tableId, [col(m, "b").id]), ctx);
    m = applyOk(m, addUniqueConstraint(tableId, [col(m, "b").id, col(m, "c").id]), ctx);
    m = applyOk(m, addIndex(tableId, [col(m, "b").id], { unique: false }), ctx);
    m = applyOk(m, addIndex(tableId, [col(m, "c").id, col(m, "b").id], { unique: true }), ctx);
    m = withForeignKey(m, {
      id: "fk_01JC8Q4Z6N7Y5V3K2M1H0G9F01",
      name: null,
      childTableId: tableId,
      childColumnIds: [col(m, "c").id],
      parentTableId: tableId,
      parentColumnIds: [col(m, "b").id],
      onDelete: "NO ACTION",
      onUpdate: "NO ACTION",
    });
    return { m, ctx, tableId };
  }

  it("reports constraints and indexes that would be dropped or shrunk, and foreign keys removed", () => {
    const { m } = keyed();
    const table = lastTable(m);
    const impact = deleteColumnImpact(m, columnId(table, "b"))!;
    expect(impact.column.name).toBe("b");
    expect(impact.primaryKey).toBe("shrunk");
    expect(impact.droppedUniqueConstraints).toHaveLength(1);
    expect(impact.shrunkUniqueConstraints).toHaveLength(1);
    expect(impact.droppedIndexes).toHaveLength(1);
    expect(impact.shrunkIndexes).toHaveLength(1);
    expect(impact.foreignKeys.map((fk) => fk.id)).toEqual(["fk_01JC8Q4Z6N7Y5V3K2M1H0G9F01"]);
    expect(impact.needsConfirmation).toBe(true);
  });

  it("needs no confirmation for an unreferenced column", () => {
    const { m } = tableWith(["a"]);
    expect(deleteColumnImpact(m, col(m, "a").id)?.needsConfirmation).toBe(false);
  });

  it("removes the column from keys and indexes, drops empty ones, and removes its foreign keys", () => {
    const { m, ctx } = keyed();
    const after = applyOk(m, deleteColumn(columnId(lastTable(m), "b")), ctx);
    const table = lastTable(after);
    expect(table.columns.map((c) => c.name)).toEqual(["a", "c"]);
    expect(table.primaryKey?.columnIds).toEqual([columnId(table, "a")]);
    expect(table.uniqueConstraints.map((u) => u.columnIds)).toEqual([[columnId(table, "c")]]);
    expect(table.indexes.map((i) => i.columnIds)).toEqual([[columnId(table, "c")]]);
    expect(after.schema.foreignKeys).toEqual([]);
    expect(findColumn(after, columnId(lastTable(m), "b"))).toBeUndefined();
  });

  it("drops the primary key when its last column is deleted", () => {
    const { m: base, ctx, tableId } = tableWith(["id"]);
    const m = applyOk(base, setPrimaryKey(tableId, [col(base, "id").id]), ctx);
    expect(deleteColumnImpact(m, col(m, "id").id)?.primaryKey).toBe("dropped");
    expect(lastTable(applyOk(m, deleteColumn(col(m, "id").id), ctx)).primaryKey).toBeNull();
  });
});
