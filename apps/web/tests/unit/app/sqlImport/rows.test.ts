/**
 * Feature 014 (FR-006 – FR-009): INSERT rows matched to a model's tables, turned into cell values,
 * appended, and checked; every row read is placed or listed with its line.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { placeRows } from "@/app/sqlImport/rows";
import type { ImportInsert, InsertValue } from "@/app/sqlImport/requestImport";
import { addColumn, updateColumn } from "@/domain/commands/columnCommands";
import { createForeignKey } from "@/domain/commands/fkCommands";
import { importSqlRows, rowsOf } from "@/domain/commands/dataCommands";
import { createIdFactory } from "@/domain/ids";
import type { Model } from "@/domain/model";
import { safeParse } from "@/domain/serialization/parse";
import { applyOk, columnId, tableNamed, testContext } from "../../../support/domain";
import { startModel } from "../../../support/historySteps";
import { REPO_ROOT } from "../../../support/paths";

/** customer(id PK, name varchar(5) NOT NULL, active boolean), order(id PK, customer_id → customer). */
function shop(): Model {
  const ctx = testContext(41);
  let model = startModel();
  const customer = () => tableNamed(model, "customer");
  model = applyOk(model, addColumn(customer().id, { name: "name", dataType: "varchar" }), ctx);
  model = applyOk(
    model,
    updateColumn(columnId(customer(), "name"), { length: 5, nullable: false }),
    ctx,
  );
  model = applyOk(model, addColumn(customer().id, { name: "active", dataType: "boolean" }), ctx);
  const order = tableNamed(model, "order");
  model = applyOk(
    model,
    createForeignKey({
      childTableId: order.id,
      childColumnIds: [columnId(order, "customer_id")],
      parentTableId: customer().id,
      parentColumnIds: [columnId(customer(), "id")],
    }),
    ctx,
  );
  return model;
}

let nextLine = 1;
function insert(table: string, columns: string[] | null, ...rows: InsertValue[][]): ImportInsert {
  const line = nextLine;
  nextLine += rows.length + 1;
  return {
    table,
    line,
    column: 1,
    columns,
    rows: rows.map((values, i) => ({ line: line + i, values })),
  };
}

const valuesOf = (model: Model, table: string) => {
  const t = tableNamed(model, table);
  return rowsOf(model, t.id).map((row) =>
    Object.fromEntries(
      Object.entries(row.values).map(([id, v]) => [t.columns.find((c) => c.id === id)!.name, v]),
    ),
  );
};

describe("placeRows", () => {
  it("fills columns by list or in table order; DEFAULT leaves the cell not set, NULL sets NULL", () => {
    nextLine = 1;
    const placed = placeRows(
      shop(),
      [
        insert("customer", null, ["1", "Ann", "true"], ["2", "Bo", null]),
        insert("Customer", ["ID", "name", "active"], ["3", "Cy", { default: true }]),
        insert("order", ["customer_id", "id"], ["1", "10"]),
      ],
      "postgresql",
      createIdFactory(),
    );
    expect(placed.report).toEqual([]);
    expect(valuesOf(placed.model, "customer")).toEqual([
      { id: "1", name: "Ann", active: "true" },
      { id: "2", name: "Bo", active: null },
      { id: "3", name: "Cy" },
    ]);
    expect(valuesOf(placed.model, "order")).toEqual([{ id: "10", customer_id: "1" }]);
    expect(placed.counts.map((c) => [c.table, c.rows])).toEqual([
      ["customer", 3],
      ["order", 1],
    ]);
    expect(placed.total).toBe(4);
  });

  it("imports rows that fail a data check and lists each with its line", () => {
    nextLine = 1;
    const placed = placeRows(
      shop(),
      [
        insert("customer", null, ["1", "Annabel", "true"], ["1", "Bo", "yes"]),
        insert("order", null, ["10", "99"]),
      ],
      "postgresql",
      createIdFactory(),
    );
    expect(placed.total).toBe(3);
    expect(placed.report.every((i) => i.code === "SF-I018" && i.severity === "flagged")).toBe(true);
    expect(placed.report.map((i) => [i.line, i.message])).toEqual([
      [1, "customer.name: Longer than 5 characters."],
      [2, "customer.active: Not a valid boolean."],
      [2, "customer: Same primary key as row 1."],
      [4, "order: No row in customer has (id) = (99)."],
    ]);
  });

  it("skips and lists rows it can't place: unknown table or column, value count", () => {
    nextLine = 1;
    const placed = placeRows(
      shop(),
      [
        insert("invoice", null, ["1"], ["2"]),
        insert("customer", ["id", "email"], ["1", "a@b"]),
        insert("customer", ["id", "id"], ["1", "1"]),
        insert("customer", ["id", "name"], ["1"], ["2", "Bo"]),
      ],
      "postgresql",
      createIdFactory(),
    );
    expect(placed.total).toBe(1);
    expect(placed.report.map((i) => [i.code, i.severity, i.line, i.message])).toEqual([
      [
        "SF-I017",
        "skipped",
        1,
        "There's no table invoice; its 2 rows on lines 1–2 aren't imported.",
      ],
      [
        "SF-I017",
        "skipped",
        4,
        "Table customer has no column email; 1 row on line 4 isn't imported.",
      ],
      ["SF-I017", "skipped", 6, "Column id is listed twice; 1 row on line 6 isn't imported."],
      [
        "SF-I017",
        "skipped",
        8,
        "This row has 1 value for 2 columns of customer; it isn't imported.",
      ],
    ]);
  });

  it("reads SQL Server 1/0 as true/false in boolean columns", () => {
    nextLine = 1;
    const placed = placeRows(
      shop(),
      [insert("customer", null, ["1", "Ann", "1"], ["2", "Bo", "0"])],
      "sqlserver",
      createIdFactory(),
    );
    expect(placed.report).toEqual([]);
    expect(valuesOf(placed.model, "customer").map((r) => r.active)).toEqual(["true", "false"]);
  });

  it("keeps a table at 1,000 rows, counting the rows already there", () => {
    nextLine = 1;
    const ctx = testContext(7);
    let model = shop();
    const order = tableNamed(model, "order");
    const existing = Array.from({ length: 998 }, () => ({}));
    model = applyOk(model, importSqlRows({ [order.id]: existing }), ctx);
    const placed = placeRows(
      model,
      [insert("order", ["id"], ["1"], ["2"], ["3"], ["4"])],
      "postgresql",
      createIdFactory(),
    );
    expect(placed.total).toBe(2);
    expect(rowsOf(placed.model, order.id)).toHaveLength(1000);
    expect(placed.report).toEqual([
      expect.objectContaining({
        code: "SF-I017",
        line: 3,
        message:
          "Table order can hold at most 1,000 rows (it has 998 rows); 2 more rows aren't imported (from line 3 on).",
      }),
    ]);
  });
});

describe("placeRows — the shop sample (SC-001)", () => {
  // What the engine returns for samples/shop-test (tests/e2e/fixtures/sql-import/README.md).
  const fixture = (name: string) =>
    JSON.parse(
      readFileSync(resolve(REPO_ROOT, "apps/web/tests/e2e/fixtures/sql-import", name), "utf8"),
    ) as { document: unknown; inserts: ImportInsert[] };
  const open = (document: unknown) => {
    const opened = safeParse(new TextEncoder().encode(JSON.stringify(document)));
    if (!opened.ok) throw new Error("fixture doesn't open");
    return opened.model;
  };

  it("places all 200 rows of schema + seed with no report items", () => {
    const { document, inserts } = fixture("shop-with-rows.result.json");
    const placed = placeRows(open(document), inserts, "postgresql", createIdFactory());
    expect(placed.report).toEqual([]);
    expect(placed.total).toBe(200);
    expect(Object.fromEntries(placed.counts.map((c) => [c.table, c.rows]))).toEqual({
      category: 8,
      customer: 15,
      address: 20,
      product: 23,
      orders: 30,
      order_item: 68,
      payment: 16,
      review: 20,
    });
  });

  it("places the seed alone into the open Shop schema", () => {
    const schema = open(fixture("shop-with-rows.result.json").document);
    const placed = placeRows(
      schema,
      fixture("shop-seed.result.json").inserts,
      "postgresql",
      createIdFactory(),
    );
    expect(placed.report).toEqual([]);
    expect(placed.total).toBe(200);
  });
});
