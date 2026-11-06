/** T034 — table commands (FR-010–FR-013). */
import { describe, expect, it } from "vitest";
import { addColumn } from "@/domain/commands/columnCommands";
import { moveTable } from "@/domain/commands/layoutCommands";
import {
  createTable,
  deleteTable,
  deleteTableImpact,
  renameTable,
} from "@/domain/commands/tableCommands";
import { estimateTableSize } from "@/domain/layout/placement";
import { emptyModel, type Model } from "@/domain/model";
import {
  applyOk,
  applyRejected,
  columnId,
  lastTable,
  tableNamed,
  testContext,
  withForeignKey,
} from "../../support/domain";

const overlaps = (model: Model): boolean => {
  const rects = model.schema.tables.map((t) => {
    const p = model.layout.tables[t.id] ?? { x: 0, y: 0 };
    const s = estimateTableSize(t);
    return { x: p.x, y: p.y, w: s.width, h: s.height };
  });
  return rects.some((a, i) =>
    rects.some(
      (b, j) => i < j && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h,
    ),
  );
};

describe("createTable", () => {
  it("assigns default unique names table_1, table_2, … (FR-012)", () => {
    const ctx = testContext();
    let m = emptyModel();
    m = applyOk(m, createTable(), ctx);
    m = applyOk(m, createTable(), ctx);
    expect(m.schema.tables.map((t) => t.name)).toEqual(["table_1", "table_2"]);
  });

  it("skips default names already taken in any case", () => {
    const ctx = testContext();
    let m = applyOk(emptyModel(), createTable(), ctx);
    m = applyOk(m, renameTable(lastTable(m).id, "TABLE_2"), ctx);
    m = applyOk(m, createTable(), ctx);
    expect(lastTable(m).name).toBe("table_1");
    m = applyOk(m, createTable(), ctx);
    expect(lastTable(m).name).toBe("table_3");
  });

  it("creates an empty table with a stable table ID and no keys", () => {
    const m = applyOk(emptyModel(), createTable(), testContext());
    expect(lastTable(m)).toMatchObject({
      id: expect.stringMatching(/^tbl_[0-9A-HJKMNP-TV-Z]{26}$/),
      columns: [],
      primaryKey: null,
      uniqueConstraints: [],
      indexes: [],
    });
  });

  it("places new tables on the 16 px grid without overlapping existing ones (FR-012)", () => {
    const ctx = testContext();
    let m = emptyModel();
    for (let i = 0; i < 12; i++) m = applyOk(m, createTable(), ctx);
    for (const table of m.schema.tables) {
      const p = m.layout.tables[table.id];
      expect(p).toBeDefined();
      expect(p!.x % 16).toBe(0);
      expect(p!.y % 16).toBe(0);
    }
    expect(overlaps(m)).toBe(false);
  });

  it("avoids tables that were moved or grew", () => {
    const ctx = testContext();
    let m = applyOk(emptyModel(), createTable(), ctx);
    const first = lastTable(m).id;
    for (let i = 0; i < 8; i++) m = applyOk(m, addColumn(first), ctx);
    m = applyOk(m, moveTable(first, { x: 400, y: 64 }), ctx);
    m = applyOk(m, createTable(), ctx);
    m = applyOk(m, createTable(), ctx);
    expect(overlaps(m)).toBe(false);
  });
});

describe("renameTable", () => {
  it("renames a table and keeps its ID (FR-004, FR-010)", () => {
    const ctx = testContext();
    let m = applyOk(emptyModel(), createTable(), ctx);
    const id = lastTable(m).id;
    m = applyOk(m, renameTable(id, "customer"), ctx);
    expect(lastTable(m)).toMatchObject({ id, name: "customer" });
  });

  it('rejects a name already in use, in any case, with "name already in use" (FR-011)', () => {
    const ctx = testContext();
    let m = applyOk(emptyModel(), createTable(), ctx);
    m = applyOk(m, renameTable(lastTable(m).id, "customer"), ctx);
    m = applyOk(m, createTable(), ctx);
    const other = lastTable(m).id;
    expect(applyRejected(m, renameTable(other, "customer"), ctx)).toMatch(/name already in use/i);
    expect(applyRejected(m, renameTable(other, "Customer"), ctx)).toMatch(/name already in use/i);
  });

  it("allows changing only the case of a table's own name", () => {
    const ctx = testContext();
    let m = applyOk(emptyModel(), createTable(), ctx);
    const id = lastTable(m).id;
    m = applyOk(m, renameTable(id, "customer"), ctx);
    m = applyOk(m, renameTable(id, "Customer"), ctx);
    expect(lastTable(m).name).toBe("Customer");
  });

  it("rejects unknown tables", () => {
    expect(applyRejected(emptyModel(), renameTable("tbl_missing", "x"), testContext())).toMatch(
      /not found/i,
    );
  });
});

describe("deleteTable and its cascade report (FR-013)", () => {
  function twoTablesWithForeignKeys() {
    const ctx = testContext();
    let m = applyOk(emptyModel(), createTable({ name: "customer" }), ctx);
    m = applyOk(
      m,
      addColumn(tableNamed(m, "customer").id, { name: "id", dataType: "bigint" }),
      ctx,
    );
    m = applyOk(m, createTable({ name: "order" }), ctx);
    m = applyOk(
      m,
      addColumn(tableNamed(m, "order").id, { name: "customer_id", dataType: "bigint" }),
      ctx,
    );
    m = applyOk(m, createTable({ name: "audit" }), ctx);
    const customer = tableNamed(m, "customer");
    const order = tableNamed(m, "order");
    m = withForeignKey(m, {
      id: "fk_01JC8Q4Z6N7Y5V3K2M1H0G9F01",
      name: null,
      childTableId: order.id,
      childColumnIds: [columnId(order, "customer_id")],
      parentTableId: customer.id,
      parentColumnIds: [columnId(customer, "id")],
      onDelete: "NO ACTION",
      onUpdate: "NO ACTION",
    });
    // Self-reference on order, to check child-and-parent removal.
    m = withForeignKey(m, {
      id: "fk_01JC8Q4Z6N7Y5V3K2M1H0G9F02",
      name: "order_self",
      childTableId: order.id,
      childColumnIds: [columnId(order, "customer_id")],
      parentTableId: order.id,
      parentColumnIds: [columnId(order, "customer_id")],
      onDelete: "NO ACTION",
      onUpdate: "NO ACTION",
    });
    return { m, ctx, customer, order };
  }

  it("reports every foreign key where the table is child or parent", () => {
    const { m, customer, order } = twoTablesWithForeignKeys();
    expect(deleteTableImpact(m, customer.id)?.foreignKeys.map((fk) => fk.id)).toEqual([
      "fk_01JC8Q4Z6N7Y5V3K2M1H0G9F01",
    ]);
    expect(deleteTableImpact(m, order.id)?.foreignKeys.map((fk) => fk.id)).toEqual([
      "fk_01JC8Q4Z6N7Y5V3K2M1H0G9F01",
      "fk_01JC8Q4Z6N7Y5V3K2M1H0G9F02",
    ]);
    expect(deleteTableImpact(m, "tbl_missing")).toBeUndefined();
  });

  it("says whether confirmation is needed: only for tables with columns or relationships", () => {
    const { m } = twoTablesWithForeignKeys();
    expect(deleteTableImpact(m, tableNamed(m, "audit").id)?.needsConfirmation).toBe(false);
    expect(deleteTableImpact(m, tableNamed(m, "order").id)?.needsConfirmation).toBe(true);
  });

  it("removes the table, its columns and keys, its foreign keys, and its layout entry", () => {
    const { m, ctx, order } = twoTablesWithForeignKeys();
    const after = applyOk(m, deleteTable(order.id), ctx);
    expect(after.schema.tables.map((t) => t.name)).toEqual(["customer", "audit"]);
    expect(after.schema.foreignKeys).toEqual([]);
    expect(after.layout.tables[order.id]).toBeUndefined();
    expect(Object.keys(after.layout.tables)).toHaveLength(2);
  });

  it("rejects unknown tables", () => {
    expect(applyRejected(emptyModel(), deleteTable("tbl_missing"), testContext())).toMatch(
      /not found/i,
    );
  });
});

describe("moveTable (Properties X/Y fields)", () => {
  it("snaps to the 16 px grid and changes only the layout", () => {
    const ctx = testContext();
    const m = applyOk(emptyModel(), createTable(), ctx);
    const id = lastTable(m).id;
    const moved = applyOk(m, moveTable(id, { x: 103, y: 57 }), ctx);
    expect(moved.layout.tables[id]).toEqual({ x: 96, y: 64 });
    expect(moved.schema).toBe(m.schema);
  });
});
