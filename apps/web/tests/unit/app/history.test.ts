/**
 * T012 (feature 006; FR-010 – FR-015, SC-001, data-model §1): the editor store's change history.
 */
import { describe, expect, it } from "vitest";
import { createIdFactory } from "@/domain/ids";
import { createTable, renameTable } from "@/domain/commands/tableCommands";
import { moveTable, setViewport } from "@/domain/commands/layoutCommands";
import {
  createEditorStore,
  selectCanRedo,
  selectCanUndo,
  selectIsDirty,
  HISTORY_LIMIT,
} from "@/app/store";
import { seeded } from "../../support/domain";
import { STEPS, startModel } from "../../support/historySteps";

const store = () =>
  createEditorStore({
    model: startModel(),
    ids: createIdFactory({ now: () => 1_700_000_000_000, random: seeded(5) }),
  });

const tableId = (s: ReturnType<typeof store>, name: string) =>
  s.getState().model.schema.tables.find((t) => t.name === name)!.id;

describe("change history", () => {
  it("undoes and redoes every command type exactly, in order", () => {
    const s = store();
    const models = [s.getState().model];
    for (const step of STEPS) {
      const result = s.getState().dispatch(step.build(s.getState().model));
      expect(result.ok, step.type).toBe(true);
      models.push(s.getState().model);
    }
    expect(s.getState().past).toHaveLength(STEPS.length);

    for (let i = STEPS.length - 1; i >= 0; i--) {
      expect(s.getState().undo()).toBe(STEPS[i]!.label);
      expect(s.getState().model).toEqual(models[i]);
    }
    expect(selectCanUndo(s.getState())).toBe(false);
    expect(s.getState().undo()).toBeNull();

    for (let i = 0; i < STEPS.length; i++) {
      expect(s.getState().redo()).toBe(STEPS[i]!.label);
      expect(s.getState().model).toEqual(models[i + 1]);
    }
    expect(selectCanRedo(s.getState())).toBe(false);
  });

  it("re-runs validation after undo and redo", () => {
    const s = store();
    const before = s.getState().issues;
    s.getState().dispatch(createTable({ name: "empty_table" }));
    const after = s.getState().issues;
    expect(after).not.toEqual(before);
    s.getState().undo();
    expect(s.getState().issues).toEqual(before);
    s.getState().redo();
    expect(s.getState().issues).toEqual(after);
  });

  it("records no entry for view-only changes, selection or focus", () => {
    const s = store();
    s.getState().dispatch(setViewport({ x: 10, y: 20, zoomPercent: 150 }));
    s.getState().select({ kind: "table", id: tableId(s, "order") });
    s.getState().setFocusedTable(tableId(s, "order"));
    expect(s.getState().past).toHaveLength(0);
  });

  it("keeps the current viewport when undoing", () => {
    const s = store();
    s.getState().dispatch(createTable({ name: "x" }));
    s.getState().dispatch(setViewport({ x: 10, y: 20, zoomPercent: 150 }));
    s.getState().undo();
    expect(s.getState().model.layout.viewport).toEqual({ x: 10, y: 20, zoomPercent: 150 });
  });

  it("records a rejected command as nothing", () => {
    const s = store();
    s.getState().dispatch(renameTable(tableId(s, "order"), "customer"));
    expect(s.getState().past).toHaveLength(0);
  });

  it("records a transaction as one entry", () => {
    const s = store();
    const start = s.getState().model;
    s.getState().transaction("move 2 tables", () => {
      s.getState().dispatch(moveTable(tableId(s, "order"), { x: 400, y: 400 }));
      s.getState().dispatch(moveTable(tableId(s, "customer"), { x: 800, y: 400 }));
    });
    expect(s.getState().past).toHaveLength(1);
    expect(s.getState().undo()).toBe("move 2 tables");
    expect(s.getState().model).toEqual(start);
  });

  it("records an empty transaction as nothing", () => {
    const s = store();
    s.getState().transaction("nothing", () => undefined);
    expect(s.getState().past).toHaveLength(0);
  });

  it(`keeps at most ${HISTORY_LIMIT} entries, dropping the oldest`, () => {
    const s = store();
    const id = tableId(s, "order");
    for (let i = 1; i <= HISTORY_LIMIT + 5; i++) {
      s.getState().dispatch(moveTable(id, { x: i * 16, y: 0 }));
    }
    expect(s.getState().past).toHaveLength(HISTORY_LIMIT);
    while (s.getState().undo() !== null) {
      // undo all that is kept
    }
    expect(s.getState().model.layout.tables[id]).toEqual({ x: 5 * 16, y: 0 });
  });

  it("clears redo on a new change", () => {
    const s = store();
    s.getState().dispatch(createTable({ name: "a" }));
    s.getState().undo();
    expect(selectCanRedo(s.getState())).toBe(true);
    s.getState().dispatch(createTable({ name: "b" }));
    expect(selectCanRedo(s.getState())).toBe(false);
  });

  it("is clean when undone to the saved revision, and dirty otherwise", () => {
    const s = store();
    s.getState().dispatch(createTable({ name: "a" }));
    s.getState().markSaved();
    s.getState().dispatch(createTable({ name: "b" }));
    expect(selectIsDirty(s.getState())).toBe(true);
    s.getState().undo();
    expect(selectIsDirty(s.getState())).toBe(false);
    s.getState().undo();
    expect(selectIsDirty(s.getState())).toBe(true);
    s.getState().redo();
    expect(selectIsDirty(s.getState())).toBe(false);
  });

  it("refuses undo and redo while read-only", () => {
    const s = store();
    s.getState().dispatch(createTable({ name: "a" }));
    s.getState().dispatch(createTable({ name: "b" }));
    s.getState().undo();
    const model = s.getState().model;
    s.getState().setReadOnly("This project is archived.");
    expect(selectCanUndo(s.getState())).toBe(false);
    expect(selectCanRedo(s.getState())).toBe(false);
    expect(s.getState().undo()).toBeNull();
    expect(s.getState().redo()).toBeNull();
    expect(s.getState().model).toBe(model);
  });

  it("clears the history on load()", () => {
    const s = store();
    s.getState().dispatch(createTable({ name: "a" }));
    s.getState().undo();
    s.getState().dispatch(createTable({ name: "b" }));
    s.getState().undo();
    s.getState().load(startModel());
    expect(s.getState().past).toHaveLength(0);
    expect(s.getState().future).toHaveLength(0);
  });

  it("restores the selection only when its target exists", () => {
    const s = store();
    const order = tableId(s, "order");
    s.getState().select({ kind: "table", id: order });
    s.getState().dispatch(renameTable(order, "orders"));
    s.getState().select(null);
    s.getState().undo();
    expect(s.getState().selection).toEqual({ kind: "table", id: order });

    // A selection left pointing at an object that no longer exists is not restored.
    s.getState().select({ kind: "column", id: "col_gone" });
    s.getState().dispatch(createTable({ name: "temp" }));
    s.getState().undo();
    expect(s.getState().selection).toBeNull();
  });
});
