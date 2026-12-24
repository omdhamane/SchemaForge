/** Feature 017 FR-008: CSV export of a table's rows, and the grid's row selection. */
import { describe, expect, it } from "vitest";
import { createDataGridStore } from "@/app/data/store";
import { parseCsv } from "@/domain/data/csv";
import { rowsToCsv } from "@/domain/data/csvExport";

describe("rowsToCsv", () => {
  const columns = [
    { id: "a", name: "id" },
    { id: "b", name: "note" },
  ];
  it("writes a header, quotes what needs it, and leaves NULL/default empty", () => {
    const csv = rowsToCsv(columns, [
      { values: { a: "1", b: 'say "hi", ok' } },
      { values: { a: "2", b: null } },
      { values: { a: "3", b: "" } },
      { values: { a: "4" } },
    ]);
    expect(csv).toBe('id,note\r\n1,"say ""hi"", ok"\r\n2,\r\n3,""\r\n4,\r\n');
  });
  it("round-trips through the CSV import parser", () => {
    const csv = rowsToCsv(columns, [{ values: { a: "1", b: "line\nbreak" } }]);
    const parsed = parseCsv(csv);
    expect(parsed.ok && parsed.csv.rows).toEqual([["1", "line\nbreak"]]);
  });
});

describe("data grid selection", () => {
  const order = ["r1", "r2", "r3", "r4", "r5"];
  it("toggles, selects ranges from the anchor, selects all and clears", () => {
    const store = createDataGridStore();
    store.getState().open("t1");
    store.getState().toggleRow("r2");
    store.getState().selectRange("r4", order);
    expect([...store.getState().selected]).toEqual(["r2", "r3", "r4"]);
    store.getState().toggleRow("r3");
    expect([...store.getState().selected].sort()).toEqual(["r2", "r4"]);
    store.getState().selectAll(order);
    expect(store.getState().selected.size).toBe(5);
    store.getState().pruneSelection(["r1", "r2"]);
    expect([...store.getState().selected]).toEqual(["r1", "r2"]);
    store.getState().clearSelection();
    expect(store.getState().selected.size).toBe(0);
  });
  it("clears the selection when the grid closes or switches table", () => {
    const store = createDataGridStore();
    store.getState().open("t1");
    store.getState().toggleRow("r1");
    store.getState().open("t2");
    expect(store.getState().selected.size).toBe(0);
    store.getState().toggleRow("r1");
    store.getState().close();
    expect(store.getState().selected.size).toBe(0);
  });
});
