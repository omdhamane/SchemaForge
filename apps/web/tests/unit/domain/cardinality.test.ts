/** T055 — cardinality is derived from constraints, never stored (FR-051–FR-054, SC-006, VIII.4). */
import { describe, expect, it } from "vitest";
import { deriveCardinality, relationshipLabel } from "@/domain/cardinality";
import { addColumn, updateColumn } from "@/domain/commands/columnCommands";
import { createForeignKey } from "@/domain/commands/fkCommands";
import {
  addIndex,
  addUniqueConstraint,
  deleteUniqueConstraint,
  setPrimaryKey,
} from "@/domain/commands/keyCommands";
import { createTable } from "@/domain/commands/tableCommands";
import { emptyModel, type ForeignKey, type Model } from "@/domain/model";
import { applyOk, columnId, tableNamed, testContext } from "../../support/domain";

const ctx = testContext();

/** customer(id PK) and orders(id PK, customer_id), plus orders.customer_id → customer.id. */
function customerOrders(): { m: Model; fk: ForeignKey } {
  let m = applyOk(emptyModel(), createTable({ name: "customer" }), ctx);
  m = applyOk(m, addColumn(tableNamed(m, "customer").id, { name: "id", dataType: "bigint" }), ctx);
  m = applyOk(
    m,
    setPrimaryKey(tableNamed(m, "customer").id, [columnId(tableNamed(m, "customer"), "id")]),
    ctx,
  );
  m = applyOk(m, createTable({ name: "orders" }), ctx);
  const orders = tableNamed(m, "orders").id;
  m = applyOk(m, addColumn(orders, { name: "id", dataType: "bigint" }), ctx);
  m = applyOk(m, addColumn(orders, { name: "customer_id", dataType: "bigint" }), ctx);
  m = applyOk(m, setPrimaryKey(orders, [columnId(tableNamed(m, "orders"), "id")]), ctx);
  m = applyOk(
    m,
    createForeignKey({
      childTableId: orders,
      childColumnIds: [columnId(tableNamed(m, "orders"), "customer_id")],
      parentTableId: tableNamed(m, "customer").id,
      parentColumnIds: [columnId(tableNamed(m, "customer"), "id")],
    }),
    ctx,
  );
  return { m, fk: m.schema.foreignKeys[0]! };
}

const orderCol = (m: Model, name: string) => columnId(tableNamed(m, "orders"), name);
const fkOf = (m: Model) => m.schema.foreignKeys[0]!;

describe("deriveCardinality", () => {
  it("is ONE_TO_MANY when the child columns are not unique", () => {
    const { m, fk } = customerOrders();
    expect(deriveCardinality(m, fk)).toEqual({
      cardinality: "ONE_TO_MANY",
      parentOptionality: "OPTIONAL",
    });
  });

  it("becomes ONE_TO_ONE when a unique constraint covers exactly the child columns — and back", () => {
    let { m } = customerOrders();
    m = applyOk(
      m,
      addUniqueConstraint(tableNamed(m, "orders").id, [orderCol(m, "customer_id")]),
      ctx,
    );
    expect(deriveCardinality(m, fkOf(m))?.cardinality).toBe("ONE_TO_ONE");
    m = applyOk(m, deleteUniqueConstraint(tableNamed(m, "orders").uniqueConstraints[0]!.id), ctx);
    expect(deriveCardinality(m, fkOf(m))?.cardinality).toBe("ONE_TO_MANY");
  });

  it("is ONE_TO_ONE when the child columns are exactly the child's primary key", () => {
    let { m } = customerOrders();
    m = applyOk(m, setPrimaryKey(tableNamed(m, "orders").id, [orderCol(m, "customer_id")]), ctx);
    expect(deriveCardinality(m, fkOf(m))?.cardinality).toBe("ONE_TO_ONE");
  });

  it("counts a unique index, but not a plain index", () => {
    let { m } = customerOrders();
    const orders = tableNamed(m, "orders").id;
    m = applyOk(m, addIndex(orders, [orderCol(m, "customer_id")], { unique: false }), ctx);
    expect(deriveCardinality(m, fkOf(m))?.cardinality).toBe("ONE_TO_MANY");
    m = applyOk(m, addIndex(orders, [orderCol(m, "customer_id")], { unique: true }), ctx);
    expect(deriveCardinality(m, fkOf(m))?.cardinality).toBe("ONE_TO_ONE");
  });

  it("compares column sets, not order, and requires exact coverage (not a superset key)", () => {
    let { m } = customerOrders();
    const orders = tableNamed(m, "orders").id;
    // A unique constraint over (customer_id, id) does not make customer_id alone unique.
    m = applyOk(
      m,
      addUniqueConstraint(orders, [orderCol(m, "id"), orderCol(m, "customer_id")]),
      ctx,
    );
    expect(deriveCardinality(m, fkOf(m))?.cardinality).toBe("ONE_TO_MANY");
  });

  it("is OPTIONAL when any child column is nullable, MANDATORY otherwise (FR-052)", () => {
    let { m } = customerOrders();
    expect(deriveCardinality(m, fkOf(m))?.parentOptionality).toBe("OPTIONAL");
    m = applyOk(m, updateColumn(orderCol(m, "customer_id"), { nullable: false }), ctx);
    expect(deriveCardinality(m, fkOf(m))?.parentOptionality).toBe("MANDATORY");
  });

  it("handles self-references", () => {
    let m = applyOk(emptyModel(), createTable({ name: "employee" }), ctx);
    const id = tableNamed(m, "employee").id;
    m = applyOk(m, addColumn(id, { name: "id", dataType: "bigint" }), ctx);
    m = applyOk(m, addColumn(id, { name: "manager_id", dataType: "bigint" }), ctx);
    const e = tableNamed(m, "employee");
    m = applyOk(m, setPrimaryKey(id, [columnId(e, "id")]), ctx);
    m = applyOk(
      m,
      createForeignKey({
        childTableId: id,
        childColumnIds: [columnId(e, "manager_id")],
        parentTableId: id,
        parentColumnIds: [columnId(e, "id")],
      }),
      ctx,
    );
    expect(deriveCardinality(m, fkOf(m))).toEqual({
      cardinality: "ONE_TO_MANY",
      parentOptionality: "OPTIONAL",
    });
    expect(relationshipLabel(m, fkOf(m))).toBe(
      "employee.manager_id references employee.id, one-to-many, optional",
    );
  });

  it("models many-to-many only as a junction table with two one-to-many relationships (FR-054)", () => {
    let { m } = customerOrders();
    m = applyOk(m, createTable({ name: "product" }), ctx);
    const product = tableNamed(m, "product").id;
    m = applyOk(m, addColumn(product, { name: "id", dataType: "bigint" }), ctx);
    m = applyOk(m, setPrimaryKey(product, [columnId(tableNamed(m, "product"), "id")]), ctx);
    m = applyOk(m, createTable({ name: "order_product" }), ctx);
    const junction = tableNamed(m, "order_product").id;
    m = applyOk(m, addColumn(junction, { name: "order_id", dataType: "bigint" }), ctx);
    m = applyOk(m, addColumn(junction, { name: "product_id", dataType: "bigint" }), ctx);
    const j = tableNamed(m, "order_product");
    m = applyOk(
      m,
      setPrimaryKey(junction, [columnId(j, "order_id"), columnId(j, "product_id")]),
      ctx,
    );
    for (const [col, parent] of [
      ["order_id", "orders"],
      ["product_id", "product"],
    ] as const) {
      m = applyOk(
        m,
        createForeignKey({
          childTableId: junction,
          childColumnIds: [columnId(j, col)],
          parentTableId: tableNamed(m, parent).id,
          parentColumnIds: [columnId(tableNamed(m, parent), "id")],
        }),
        ctx,
      );
    }
    const junctionFks = m.schema.foreignKeys.filter((fk) => fk.childTableId === junction);
    expect(junctionFks.map((fk) => deriveCardinality(m, fk))).toEqual([
      { cardinality: "ONE_TO_MANY", parentOptionality: "MANDATORY" },
      { cardinality: "ONE_TO_MANY", parentOptionality: "MANDATORY" },
    ]);
  });

  it("returns undefined for a foreign key with dangling references", () => {
    const { m, fk } = customerOrders();
    expect(deriveCardinality(m, { ...fk, childTableId: "tbl_missing" })).toBeUndefined();
  });
});

describe("relationshipLabel (accessible name, FR-091)", () => {
  it('reads "order.customer_id references customer.id, one-to-many, mandatory"', () => {
    let { m } = customerOrders();
    m = applyOk(m, updateColumn(orderCol(m, "customer_id"), { nullable: false }), ctx);
    expect(relationshipLabel(m, fkOf(m))).toBe(
      "orders.customer_id references customer.id, one-to-many, mandatory",
    );
  });

  it("uses parentheses for composite keys", () => {
    const { m, fk } = customerOrders();
    const composite = {
      ...fk,
      childColumnIds: [orderCol(m, "id"), orderCol(m, "customer_id")] as [string, string],
    };
    expect(relationshipLabel(m, composite)).toMatch(
      /^orders\(id, customer_id\) references customer\.id,/,
    );
  });
});
