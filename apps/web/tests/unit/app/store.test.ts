/** T029 — editor store: document, revision/dirty state, derived issues, selection (FR-070, FR-085, FR-087). */
import { describe, expect, it } from "vitest";
import { createEditorStore, selectIsDirty } from "@/app/store";
import { defineCommand } from "@/domain/commands/core";
import { createIdFactory } from "@/domain/ids";
import { emptyModel, type Model, type Table } from "@/domain/model";
import { createValidationEngine } from "@/domain/validation/engine";

const ids = () => createIdFactory({ now: () => 1_700_000_000_000, random: () => 0.25 });

const addTable = defineCommand("test.addTable", (model, ctx) => {
  const table: Table = {
    id: ctx.ids.newId("tbl"),
    name: "customer",
    columns: [],
    primaryKey: null,
    uniqueConstraints: [],
    indexes: [],
  };
  return {
    ok: true,
    model: { ...model, schema: { ...model.schema, tables: [...model.schema.tables, table] } },
  };
});

const zoom = defineCommand(
  "test.zoom",
  (model) => ({
    ok: true,
    model: {
      ...model,
      layout: { ...model.layout, viewport: { ...model.layout.viewport, zoomPercent: 150 } },
    },
  }),
  { viewOnly: true },
);

const reject = defineCommand("test.reject", () => ({ ok: false, reason: "nope" }));

/** Engine with one rule: warn on every table without a primary key. */
const engine = () =>
  createValidationEngine([
    {
      code: "SF-V012",
      severity: "warning",
      check: (model: Model) =>
        model.schema.tables
          .filter((t) => t.primaryKey === null)
          .map((t) => ({
            targetKind: "table" as const,
            targetId: t.id,
            tableId: t.id,
            message: "no pk",
          })),
    },
  ]);

describe("editor store", () => {
  it("starts with an empty, clean, valid model and no selection", () => {
    const store = createEditorStore({ ids: ids(), engine: engine() });
    const s = store.getState();
    expect(s.model).toEqual(emptyModel());
    expect(s.revision).toBe(0);
    expect(selectIsDirty(s)).toBe(false);
    expect(s.issues).toEqual([]);
    expect(s.selection).toBeNull();
  });

  it("dispatch applies a command, bumps the revision, marks dirty, and re-derives issues", () => {
    const store = createEditorStore({ ids: ids(), engine: engine() });
    const result = store.getState().dispatch(addTable);
    const s = store.getState();
    expect(result.ok).toBe(true);
    expect(s.revision).toBe(1);
    expect(selectIsDirty(s)).toBe(true);
    expect(s.issues.map((i) => i.code)).toEqual(["SF-V012"]);
  });

  it("view-only commands change the model but never the dirty state (FR-087)", () => {
    const store = createEditorStore({ ids: ids(), engine: engine() });
    store.getState().dispatch(zoom);
    const s = store.getState();
    expect(s.model.layout.viewport.zoomPercent).toBe(150);
    expect(selectIsDirty(s)).toBe(false);
  });

  it("rejected commands leave state untouched and return the reason", () => {
    const store = createEditorStore({ ids: ids(), engine: engine() });
    const before = store.getState();
    const result = store.getState().dispatch(reject);
    expect(result).toMatchObject({ ok: false, reason: "nope" });
    expect(store.getState().model).toBe(before.model);
    expect(store.getState().revision).toBe(before.revision);
  });

  it("markSaved clears the dirty state; a later change makes it dirty again", () => {
    const store = createEditorStore({ ids: ids(), engine: engine() });
    store.getState().dispatch(addTable);
    store.getState().markSaved();
    expect(selectIsDirty(store.getState())).toBe(false);
    store.getState().dispatch(addTable);
    expect(selectIsDirty(store.getState())).toBe(true);
  });

  it("load replaces the document, clears selection and focus, and is clean", () => {
    const store = createEditorStore({ ids: ids(), engine: engine() });
    store.getState().dispatch(addTable);
    const tableId = store.getState().model.schema.tables[0]?.id ?? "";
    store.getState().select({ kind: "table", id: tableId });
    store.getState().setFocusedTable(tableId);
    store.getState().load(emptyModel());
    const s = store.getState();
    expect(s.model.schema.tables).toEqual([]);
    expect(s.selection).toBeNull();
    expect(s.focusedTableId).toBeNull();
    expect(selectIsDirty(s)).toBe(false);
    expect(s.issues).toEqual([]);
  });

  it("tracks selection and canvas focus", () => {
    const store = createEditorStore({ ids: ids(), engine: engine() });
    store.getState().select({ kind: "column", id: "col_X" });
    expect(store.getState().selection).toEqual({ kind: "column", id: "col_X" });
    store.getState().setFocusedTable("tbl_X");
    expect(store.getState().focusedTableId).toBe("tbl_X");
    store.getState().select(null);
    expect(store.getState().selection).toBeNull();
  });
});
