/** T095 — pure helpers behind canvas keyboard navigation and movement. */
import { describe, expect, it } from "vitest";
import { adjacentTableId, moveOffset } from "@/app/canvasKeyboard";
import { createTable } from "@/domain/commands/tableCommands";
import { emptyModel, type Model } from "@/domain/model";
import { applyOk, testContext } from "../../support/domain";

const ctx = testContext();
function named(...names: string[]): Model {
  let m = emptyModel();
  for (const name of names) m = applyOk(m, createTable({ name }), ctx);
  return m;
}
const idOf = (m: Model, name: string) => m.schema.tables.find((t) => t.name === name)!.id;

describe("adjacentTableId", () => {
  it("is null without tables", () => {
    expect(adjacentTableId(emptyModel(), null, "next")).toBeNull();
  });

  it("starts at the first table when nothing (or an unknown table) is focused", () => {
    const m = named("orders", "Address", "customer");
    expect(adjacentTableId(m, null, "prev")).toBe(idOf(m, "Address"));
    expect(adjacentTableId(m, "tbl_gone", "next")).toBe(idOf(m, "Address"));
  });

  it("clamps at both ends and jumps to first/last", () => {
    const m = named("orders", "Address", "customer");
    expect(adjacentTableId(m, idOf(m, "Address"), "prev")).toBe(idOf(m, "Address"));
    expect(adjacentTableId(m, idOf(m, "orders"), "next")).toBe(idOf(m, "orders"));
    expect(adjacentTableId(m, idOf(m, "customer"), "first")).toBe(idOf(m, "Address"));
    expect(adjacentTableId(m, idOf(m, "customer"), "last")).toBe(idOf(m, "orders"));
  });
});

describe("moveOffset", () => {
  it("is one 16 px step with Shift and four steps with Ctrl/Cmd+Shift", () => {
    expect(moveOffset("Shift+ArrowLeft")).toEqual({ dx: -16, dy: 0 });
    expect(moveOffset("Shift+ArrowDown")).toEqual({ dx: 0, dy: 16 });
    expect(moveOffset("Mod+Shift+ArrowUp")).toEqual({ dx: 0, dy: -64 });
    expect(moveOffset("Mod+Shift+ArrowRight")).toEqual({ dx: 64, dy: 0 });
  });

  it("is null for anything else", () => {
    expect(moveOffset(undefined)).toBeNull();
    expect(moveOffset("Shift+L")).toBeNull();
  });
});
