/** SF-V004 boundaries: case alone never warns; reserved words and special characters do. */
import { describe, expect, it } from "vitest";
import { emptyModel, type Model } from "@/domain/model";
import { V004 } from "@/domain/validation/rules/names";

const T = "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E";

function withTableName(name: string): Model {
  const base = emptyModel();
  return {
    ...base,
    schema: {
      ...base.schema,
      tables: [{ id: T, name, columns: [], primaryKey: null, uniqueConstraints: [], indexes: [] }],
    },
  } as Model;
}

describe("SF-V004", () => {
  it.each(["Customer", "OrderLine", "CUSTOMER_2", "customer"])("does not warn for %s", (name) => {
    expect(V004.check(withTableName(name), { brokenIds: new Set() })).toEqual([]);
  });

  it.each(["ORDER", "Order", "select", "first name", "Last-Name", "2nd"])(
    "warns for %s",
    (name) => {
      expect(V004.check(withTableName(name), { brokenIds: new Set() })).toHaveLength(1);
    },
  );
});
