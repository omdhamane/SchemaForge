/** Feature 019 (FR-004): the explorer's keys from the revision, search and inserted text. */
import { describe, expect, it } from "vitest";
import { buildExplorer, filterExplorer, quoteIdent, selectFrom } from "@/app/worksheet/explorer";
import type { Model } from "@/domain/model";

const model = {
  formatVersion: 1,
  dialect: "postgresql",
  schema: {
    tables: [
      {
        id: "t1",
        name: "person",
        columns: [{ id: "c1", name: "id" }],
        primaryKey: { id: "pk1", name: null, columnIds: ["c1"] },
        uniqueConstraints: [],
        indexes: [],
      },
      {
        id: "t2",
        name: "orders",
        columns: [
          { id: "c2", name: "id" },
          { id: "c3", name: "person_id" },
        ],
        primaryKey: null,
        uniqueConstraints: [],
        indexes: [],
      },
    ],
    foreignKeys: [
      {
        id: "fk1",
        name: null,
        childTableId: "t2",
        childColumnIds: ["c3"],
        parentTableId: "t1",
        parentColumnIds: ["c1"],
        onDelete: "NO ACTION",
        onUpdate: "NO ACTION",
      },
    ],
  },
  layout: { tables: {}, viewport: { x: 0, y: 0, zoomPercent: 100 } },
} as unknown as Model;

const sessionTables = [
  { name: "person", columns: [{ name: "id", type: "integer" }] },
  {
    name: "orders",
    columns: [
      { name: "id", type: "integer" },
      { name: "person_id", type: "integer" },
    ],
  },
];

describe("explorer", () => {
  it("takes names and types from the session and keys from the revision", () => {
    const tree = buildExplorer(sessionTables, model);
    expect(tree[0]!.columns[0]).toEqual({
      name: "id",
      type: "integer",
      primaryKey: true,
      references: null,
    });
    expect(tree[1]!.columns[1]).toMatchObject({ primaryKey: false, references: "person" });
    expect(buildExplorer(sessionTables, null)[0]!.columns[0]!.primaryKey).toBe(false);
  });

  it("search keeps matching tables whole, or only matching columns", () => {
    const tree = buildExplorer(sessionTables, model);
    expect(filterExplorer(tree, "ORD").map((t) => t.columns.length)).toEqual([2]);
    expect(filterExplorer(tree, "person_")).toEqual([
      { name: "orders", columns: [tree[1]!.columns[1]] },
    ]);
    expect(filterExplorer(tree, "  ")).toHaveLength(2);
  });

  it("quotes identifiers only when needed", () => {
    expect(quoteIdent("person")).toBe("person");
    expect(quoteIdent("Order Items")).toBe('"Order Items"');
    expect(selectFrom("person")).toBe("SELECT * FROM person LIMIT 100;");
  });
});
