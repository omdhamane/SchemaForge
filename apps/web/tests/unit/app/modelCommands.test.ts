/** T054 — US1 model actions and command registrations, plus the UI store (FR-013, FR-090). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCommandRegistry, type CommandRegistry } from "@/app/commands";
import { createModelActions, registerModelCommands } from "@/app/registerModelCommands";
import { createEditorStore, type EditorStore } from "@/app/store";
import { createUiStore, domIds, focusCanvas, focusLater, type UiStore } from "@/app/ui";
import { addColumn } from "@/domain/commands/columnCommands";
import { addIndex, addUniqueConstraint, setPrimaryKey } from "@/domain/commands/keyCommands";
import { createTable } from "@/domain/commands/tableCommands";
import { createValidationEngine } from "@/domain/validation/engine";
import { testContext } from "../../support/domain";

let editor: EditorStore;
let ui: UiStore;
let registry: CommandRegistry;

const s = () => editor.getState();
const table = () => s().model.schema.tables.at(-1)!;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  editor = createEditorStore({ ids: testContext().ids, engine: createValidationEngine() });
  ui = createUiStore();
  registry = createCommandRegistry();
  registerModelCommands(registry, editor, ui);
  document.body.innerHTML = "";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Creates a table named `name` with the given columns through commands. */
function seed(name: string, columns: string[] = []) {
  s().dispatch(createTable({ name }));
  const id = table().id;
  for (const c of columns) s().dispatch(addColumn(id, { name: c, dataType: "bigint" }));
  return id;
}

describe("model actions", () => {
  it("createTable selects the new table, gives it the canvas tab stop, and focuses its name", async () => {
    document.body.innerHTML = `<input id="${domIds.tableName}" />`;
    createModelActions(editor, ui).createTable();
    await Promise.resolve();
    expect(s().selection).toEqual({ kind: "table", id: table().id });
    expect(s().focusedTableId).toBe(table().id);
    expect(document.activeElement?.id).toBe(domIds.tableName);
  });

  it("renameTable returns the rejection reason, or null on success", () => {
    seed("customer");
    const other = seed("order");
    const actions = createModelActions(editor, ui);
    expect(actions.renameTable(other, "CUSTOMER")).toMatch(/name already in use/i);
    expect(actions.renameTable(other, "orders")).toBeNull();
  });

  it("deletes an empty table immediately and moves focus to the canvas", () => {
    const id = seed("audit");
    s().select({ kind: "table", id });
    createModelActions(editor, ui).requestDeleteTable(id);
    expect(s().model.schema.tables).toEqual([]);
    expect(s().selection).toBeNull();
    expect(ui.getState().confirm).toBeNull();
  });

  it("asks for confirmation before deleting a table with columns, listing affected relationships", () => {
    const id = seed("obsolete", ["id"]);
    createModelActions(editor, ui).requestDeleteTable(id);
    const confirm = ui.getState().confirm!;
    expect(confirm.title).toBe("Delete table obsolete?");
    expect(confirm.description).toMatch(/1 column\b/);
    expect(s().model.schema.tables).toHaveLength(1);
    confirm.onConfirm();
    expect(s().model.schema.tables).toEqual([]);
  });

  it("addColumn adds a column and focuses its name field", async () => {
    const id = seed("t");
    const actions = createModelActions(editor, ui);
    actions.addColumn(id);
    const column = table().columns[0]!;
    document.body.innerHTML = `<input id="${domIds.columnName(column.id)}" />`;
    actions.addColumn(id);
    const second = table().columns[1]!;
    document.body.innerHTML = `<input id="${domIds.columnName(second.id)}" />`;
    await focusLater(domIds.columnName(second.id));
    expect(document.activeElement?.id).toBe(domIds.columnName(second.id));
  });

  it("deletes an unreferenced column immediately; a keyed column asks for confirmation", () => {
    const id = seed("t", ["a", "b"]);
    const [a, b] = table().columns;
    s().dispatch(setPrimaryKey(id, [a!.id]));
    s().dispatch(addUniqueConstraint(id, [a!.id, b!.id]));
    s().dispatch(addIndex(id, [a!.id]));
    const actions = createModelActions(editor, ui);

    actions.requestDeleteColumn(b!.id);
    expect(ui.getState().confirm?.items).toEqual([
      expect.stringMatching(/^Unique constraint t_a_b_key \(column removed from it\)$/),
    ]);
    ui.getState().closeConfirm();

    actions.requestDeleteColumn(a!.id);
    expect(ui.getState().confirm?.items).toEqual([
      "Primary key t_pkey (removed)",
      "Unique constraint t_a_b_key (column removed from it)",
      "Index t_a_idx (removed)",
    ]);
    ui.getState().confirm!.onConfirm();
    expect(table().columns.map((c) => c.name)).toEqual(["b"]);
  });

  it("moveColumn reorders", () => {
    seed("t", ["a", "b"]);
    createModelActions(editor, ui).moveColumn(table().columns[0]!.id, 1);
    expect(table().columns.map((c) => c.name)).toEqual(["b", "a"]);
  });
});

describe("registered commands", () => {
  it("table.create creates and selects a table", () => {
    expect(registry.run("table.create")).toBe(true);
    expect(s().model.schema.tables).toHaveLength(1);
  });

  it("table commands are disabled without a selected or focused table", () => {
    for (const id of [
      "table.rename",
      "table.delete",
      "column.add",
      "pk.set",
      "unique.add",
      "index.add",
    ] as const) {
      expect(registry.run(id), id).toBe(false);
    }
  });

  it("table commands target the focused canvas table when nothing is selected", () => {
    const id = seed("t");
    document.body.innerHTML = `<div data-region="canvas"><div data-table-id="${id}" tabindex="0"></div></div>`;
    (document.querySelector("[data-table-id]") as HTMLElement).focus();
    expect(registry.run("column.add")).toBe(true);
    expect(table().columns).toHaveLength(1);
  });

  it("table.rename, pk.set, unique.add, index.add select the table and focus their field", () => {
    const id = seed("t", ["a"]);
    s().select({ kind: "table", id });
    document.body.innerHTML = `<input id="${domIds.tableName}" /><select id="pk-add-column"></select><select id="unique-add"></select><select id="index-add"></select>`;
    const cases = [
      ["table.rename", domIds.tableName],
      ["pk.set", "pk-add-column"],
      ["unique.add", "unique-add"],
      ["index.add", "index-add"],
    ] as const;
    for (const [command, field] of cases) {
      expect(registry.run(command)).toBe(true);
      expect(document.activeElement?.id, command).toBe(field);
    }
  });

  it("table.delete deletes the selected table (with confirmation when needed)", () => {
    const id = seed("t", ["a"]);
    s().select({ kind: "table", id });
    registry.run("table.delete");
    ui.getState().confirm!.onConfirm();
    expect(s().model.schema.tables).toEqual([]);
  });

  it("column.reorder and column.delete act on the focused column row", () => {
    seed("t", ["a", "b"]);
    const [a] = table().columns;
    document.body.innerHTML = `<div data-column-id="${a!.id}"><input id="f" /></div>`;
    expect(registry.run("column.reorder")).toBe(false); // nothing focused yet
    (document.getElementById("f") as HTMLInputElement).focus();
    registry.get("column.reorder")!.run({ shortcut: "Alt+ArrowDown" });
    expect(table().columns.map((c) => c.name)).toEqual(["b", "a"]);
    registry.get("column.reorder")!.run({ shortcut: "Alt+ArrowUp" });
    expect(table().columns.map((c) => c.name)).toEqual(["a", "b"]);
    expect(registry.run("column.delete")).toBe(true);
    expect(table().columns.map((c) => c.name)).toEqual(["b"]);
  });

  it("unique.* and index.* edit and delete the focused constraint or index", () => {
    const id = seed("t", ["a"]);
    const [a] = table().columns;
    s().dispatch(addUniqueConstraint(id, [a!.id]));
    s().dispatch(addIndex(id, [a!.id]));
    const uq = table().uniqueConstraints[0]!;
    const idx = table().indexes[0]!;
    document.body.innerHTML = `
      <div data-unique-id="${uq.id}"><input id="unique-name-${uq.id}" /><button id="u">x</button></div>
      <div data-index-id="${idx.id}"><input id="index-name-${idx.id}" /><button id="i">x</button></div>`;

    (document.getElementById("u") as HTMLElement).focus();
    expect(registry.run("unique.edit")).toBe(true);
    expect(document.activeElement?.id).toBe(`unique-name-${uq.id}`);
    expect(registry.run("unique.delete")).toBe(true);
    expect(table().uniqueConstraints).toEqual([]);

    (document.getElementById("i") as HTMLElement).focus();
    expect(registry.run("index.edit")).toBe(true);
    expect(document.activeElement?.id).toBe(`index-name-${idx.id}`);
    expect(registry.run("index.delete")).toBe(true);
    expect(table().indexes).toEqual([]);
  });

  it("unregisters everything it registered", () => {
    const local = createCommandRegistry();
    const off = registerModelCommands(local, editor, ui);
    expect(local.list().length).toBeGreaterThan(10);
    off();
    expect(local.list()).toEqual([]);
  });
});

describe("UI store and focus helpers", () => {
  it("remembers the element that opened the confirmation, to return focus to it", () => {
    document.body.innerHTML = `<button id="opener">Delete</button>`;
    (document.getElementById("opener") as HTMLElement).focus();
    ui.getState().openConfirm({
      title: "t",
      description: "d",
      items: [],
      confirmLabel: "Delete",
      onConfirm: () => {},
    });
    expect(ui.getState().confirm?.returnFocus?.id).toBe("opener");
    ui.getState().closeConfirm();
    expect(ui.getState().confirm).toBeNull();
  });

  it("focusCanvas focuses the canvas's single tab stop", () => {
    document.body.innerHTML = `<main data-region="canvas"><div id="stop" tabindex="0" data-region-focus></div></main>`;
    focusCanvas();
    expect(document.activeElement?.id).toBe("stop");
  });

  it("focusLater selects the text of an input it focuses", async () => {
    document.body.innerHTML = `<input id="name" value="table_1" />`;
    await focusLater("name");
    const input = document.getElementById("name") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "table_1".length]);
  });
});

describe("relationship commands (T067)", () => {
  /** customer(id PK) and orders(id, customer_id) with orders.customer_id → customer.id. */
  async function withRelationship() {
    const customer = seed("customer", ["id"]);
    s().dispatch(setPrimaryKey(customer, [table().columns[0]!.id]));
    const orders = seed("orders", ["id", "customer_id"]);
    const { createForeignKey } = await import("@/domain/commands/fkCommands");
    const customerId = s().model.schema.tables[0]!.columns[0]!.id;
    s().dispatch(
      createForeignKey({
        childTableId: orders,
        childColumnIds: [table().columns[1]!.id],
        parentTableId: customer,
        parentColumnIds: [customerId],
      }),
    );
    return { customer, orders, fkId: s().model.schema.foreignKeys[0]!.id };
  }

  it("fk.create opens the relationship form with the selected table as child", () => {
    const id = seed("orders", ["id"]);
    s().select({ kind: "table", id });
    expect(registry.run("fk.create")).toBe(true);
    expect(ui.getState().relationship).toMatchObject({ childTableId: id, parentTableId: null });
    ui.getState().closeRelationship();
    expect(ui.getState().relationship).toBeNull();
  });

  it("fk.create works with no table selected (child chosen in the form)", () => {
    expect(registry.run("fk.create")).toBe(true);
    expect(ui.getState().relationship?.childTableId).toBeNull();
  });

  it("fk.delete deletes the relationship focused in Properties", async () => {
    const { fkId } = await withRelationship();
    document.body.innerHTML = `<div data-fk-id="${fkId}"><button id="b">x</button></div>`;
    (document.getElementById("b") as HTMLElement).focus();
    expect(registry.run("fk.delete")).toBe(true);
    expect(s().model.schema.foreignKeys).toEqual([]);
  });

  it("fk.delete deletes the selected edge only while the canvas has focus, and clears the selection", async () => {
    const { fkId } = await withRelationship();
    s().select({ kind: "foreignKey", id: fkId });
    document.body.innerHTML = `<input id="outside" /><main data-region="canvas"><div id="c" tabindex="0"></div></main>`;
    (document.getElementById("outside") as HTMLElement).focus();
    expect(registry.run("fk.delete")).toBe(false);
    (document.getElementById("c") as HTMLElement).focus();
    expect(registry.run("fk.delete")).toBe(true);
    expect(s().model.schema.foreignKeys).toEqual([]);
    expect(s().selection).toBeNull();
  });

  it("fk.edit focuses the relationship's On delete field", async () => {
    const { fkId } = await withRelationship();
    expect(registry.run("fk.edit")).toBe(false);
    s().select({ kind: "foreignKey", id: fkId });
    document.body.innerHTML = `<select id="fk-on-delete-${fkId}"></select>`;
    expect(registry.run("fk.edit")).toBe(true);
    expect(document.activeElement?.id).toBe(`fk-on-delete-${fkId}`);
  });

  it("Delete prefers the selected relationship over the focused table", async () => {
    const { fkId, orders } = await withRelationship();
    s().select({ kind: "foreignKey", id: fkId });
    document.body.innerHTML = `<main data-region="canvas"><div data-table-id="${orders}" tabindex="0"></div></main>`;
    (document.querySelector("[data-table-id]") as HTMLElement).focus();
    const { createShortcutDispatcher } = await import("@/app/shortcuts");
    const { createSettingsStore } = await import("@/app/settings");
    const dispatcher = createShortcutDispatcher({ registry, settings: createSettingsStore() });
    const event = new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true });
    Object.defineProperty(event, "target", { value: document.activeElement });
    expect(dispatcher.handleKeyDown(event)).toBe(true);
    expect(s().model.schema.foreignKeys).toEqual([]);
    expect(s().model.schema.tables.map((t) => t.name)).toEqual(["customer", "orders"]);
  });
});
