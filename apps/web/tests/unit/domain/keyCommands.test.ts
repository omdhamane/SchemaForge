/** T036 — primary key, unique constraints, indexes (FR-030–FR-036). */
import { describe, expect, it } from "vitest";
import { addColumn, updateColumn } from "@/domain/commands/columnCommands";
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
import { createTable } from "@/domain/commands/tableCommands";
import { emptyModel, type Model } from "@/domain/model";
import { applyOk, applyRejected, lastTable, testContext } from "../../support/domain";

function table(names: string[]) {
  const ctx = testContext();
  let m = applyOk(emptyModel(), createTable({ name: "order_item" }), ctx);
  const tableId = lastTable(m).id;
  for (const name of names) m = applyOk(m, addColumn(tableId, { name, dataType: "integer" }), ctx);
  return { m, ctx, tableId };
}
const id = (m: Model, name: string) => lastTable(m).columns.find((c) => c.name === name)!.id;

describe("setPrimaryKey", () => {
  it("keeps the given column order and makes the columns NOT NULL (FR-030, FR-031)", () => {
    const { m, ctx, tableId } = table(["order_id", "line_no"]);
    const after = applyOk(m, setPrimaryKey(tableId, [id(m, "line_no"), id(m, "order_id")]), ctx);
    const t = lastTable(after);
    expect(t.primaryKey).toMatchObject({ id: expect.stringMatching(/^pk_/), name: null });
    expect(t.primaryKey?.columnIds).toEqual([id(m, "line_no"), id(m, "order_id")]);
    expect(t.columns.every((c) => !c.nullable)).toBe(true);
  });

  it("keeps a single primary key per table and its ID and name across edits", () => {
    const { m, ctx, tableId } = table(["a", "b"]);
    let after = applyOk(m, setPrimaryKey(tableId, [id(m, "a")]), ctx);
    after = applyOk(after, renamePrimaryKey(tableId, "order_item_pk"), ctx);
    const pkId = lastTable(after).primaryKey?.id;
    after = applyOk(after, setPrimaryKey(tableId, [id(m, "a"), id(m, "b")]), ctx);
    expect(lastTable(after).primaryKey).toMatchObject({ id: pkId, name: "order_item_pk" });
  });

  it("removes the primary key when given no columns", () => {
    const { m, ctx, tableId } = table(["a"]);
    const after = applyOk(
      applyOk(m, setPrimaryKey(tableId, [id(m, "a")]), ctx),
      setPrimaryKey(tableId, []),
      ctx,
    );
    expect(lastTable(after).primaryKey).toBeNull();
  });

  it("rejects duplicate columns and columns of another table", () => {
    const { m, ctx, tableId } = table(["a"]);
    expect(applyRejected(m, setPrimaryKey(tableId, [id(m, "a"), id(m, "a")]), ctx)).toMatch(
      /more than once/i,
    );
    expect(
      applyRejected(m, setPrimaryKey(tableId, ["col_01JC8Q4Z6N7Y5V3K2M1H0G9ZZZ"]), ctx),
    ).toMatch(/not in table/i);
  });

  it("treats an empty or blank name as 'use the derived name' (null)", () => {
    const { m, ctx, tableId } = table(["a"]);
    let after = applyOk(m, setPrimaryKey(tableId, [id(m, "a")]), ctx);
    after = applyOk(after, renamePrimaryKey(tableId, "   "), ctx);
    expect(lastTable(after).primaryKey?.name).toBeNull();
  });
});

describe("unique constraints (FR-032, FR-033)", () => {
  it("adds, edits, and deletes unique constraints over ordered columns", () => {
    const { m, ctx, tableId } = table(["a", "b"]);
    let after = applyOk(m, addUniqueConstraint(tableId, [id(m, "b"), id(m, "a")]), ctx);
    const uq = lastTable(after).uniqueConstraints[0]!;
    expect(uq).toMatchObject({
      id: expect.stringMatching(/^uq_/),
      name: null,
      columnIds: [id(m, "b"), id(m, "a")],
    });
    after = applyOk(
      after,
      updateUniqueConstraint(uq.id, { columnIds: [id(m, "a")], name: "uq_a" }),
      ctx,
    );
    expect(lastTable(after).uniqueConstraints[0]).toMatchObject({
      id: uq.id,
      name: "uq_a",
      columnIds: [id(m, "a")],
    });
    after = applyOk(after, deleteUniqueConstraint(uq.id), ctx);
    expect(lastTable(after).uniqueConstraints).toEqual([]);
  });

  it("does not change nullability (unlike a primary key)", () => {
    const { m, ctx, tableId } = table(["a"]);
    const after = applyOk(m, addUniqueConstraint(tableId, [id(m, "a")]), ctx);
    expect(lastTable(after).columns[0]?.nullable).toBe(true);
  });

  it("rejects an empty column list", () => {
    const { m, ctx, tableId } = table(["a"]);
    expect(applyRejected(m, addUniqueConstraint(tableId, []), ctx)).toMatch(/at least one column/i);
  });
});

describe("indexes (FR-034, FR-035)", () => {
  it("adds an ordered B-tree index with a unique flag, edits it, and deletes it", () => {
    const { m, ctx, tableId } = table(["customer_id", "created_at"]);
    let after = applyOk(m, addIndex(tableId, [id(m, "customer_id"), id(m, "created_at")]), ctx);
    const idx = lastTable(after).indexes[0]!;
    expect(idx).toEqual({
      id: expect.stringMatching(/^idx_/),
      name: null,
      columnIds: [id(m, "customer_id"), id(m, "created_at")],
      unique: false,
    });
    after = applyOk(after, updateIndex(idx.id, { unique: true }), ctx);
    expect(lastTable(after).indexes[0]?.unique).toBe(true);
    after = applyOk(after, deleteIndex(idx.id), ctx);
    expect(lastTable(after).indexes).toEqual([]);
  });

  it("keeps a column's other properties untouched", () => {
    const { m, ctx, tableId } = table(["a"]);
    const before = applyOk(m, updateColumn(id(m, "a"), { nullable: true }), ctx);
    const after = applyOk(before, addIndex(tableId, [id(m, "a")], { unique: true }), ctx);
    expect(lastTable(after).columns).toEqual(lastTable(before).columns);
  });

  it("rejects unknown indexes and constraints", () => {
    const { m, ctx } = table([]);
    expect(applyRejected(m, deleteIndex("idx_missing"), ctx)).toMatch(/not found/i);
    expect(applyRejected(m, deleteUniqueConstraint("uq_missing"), ctx)).toMatch(/not found/i);
  });
});
