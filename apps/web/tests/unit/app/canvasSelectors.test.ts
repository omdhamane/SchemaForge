/** T033b — canvas focus order is case-insensitive (contracts/naming.md, ui-commands.md). */
import { describe, expect, it } from "vitest";
import { tablesInFocusOrder } from "@/app/canvasSelectors";
import { deepFreeze, emptyModel, type Model, type Table } from "@/domain/model";

const table = (id: string, name: string): Table => ({
  id,
  name,
  columns: [],
  primaryKey: null,
  uniqueConstraints: [],
  indexes: [],
});

function model(tables: Table[]): Model {
  const base = emptyModel();
  return deepFreeze({ ...base, schema: { tables, foreignKeys: [] } });
}

describe("tablesInFocusOrder", () => {
  it("sorts by lowercase name, so `Order` comes after `customer` (not before, as code-unit order would)", () => {
    const m = model([
      table("tbl_01JC8Q4Z6N7Y5V3K2M1H0G9A01", "Order"),
      table("tbl_01JC8Q4Z6N7Y5V3K2M1H0G9A02", "customer"),
      table("tbl_01JC8Q4Z6N7Y5V3K2M1H0G9A03", "address"),
    ]);
    expect(tablesInFocusOrder(m).map((t) => t.name)).toEqual(["address", "customer", "Order"]);
  });

  it("breaks ties between names that differ only in case by exact name, then by ID", () => {
    const m = model([
      table("tbl_01JC8Q4Z6N7Y5V3K2M1H0G9A03", "order"),
      table("tbl_01JC8Q4Z6N7Y5V3K2M1H0G9A02", "Order"),
      table("tbl_01JC8Q4Z6N7Y5V3K2M1H0G9A04", "order"),
    ]);
    expect(tablesInFocusOrder(m).map((t) => t.id.slice(-3))).toEqual(["A02", "A03", "A04"]);
  });
});
