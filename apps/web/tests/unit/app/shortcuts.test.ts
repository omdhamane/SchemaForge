/**
 * T092 — keyboard shortcuts with every app command registered (FR-093, WCAG 2.1.4,
 * contracts/ui-commands.md). Single-character shortcuts (T, C, R, +, -, 0, ?) fire only while the
 * canvas has focus and the setting is on; modifier shortcuts and the palette always work.
 */
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCanvasController, type CanvasController } from "@/app/canvasController";
import { COMMAND_IDS, createCommandRegistry, type CommandRegistry } from "@/app/commands";
import { registerAppCommands } from "@/app/registerAppCommands";
import { createSettingsStore, type SettingsStore } from "@/app/settings";
import { ariaKeyShortcuts, createShortcutDispatcher } from "@/app/shortcuts";
import { createEditorStore, type EditorStore } from "@/app/store";
import { createUiStore, type UiStore } from "@/app/ui";
import { createTable } from "@/domain/commands/tableCommands";
import { createDefaultValidationEngine } from "@/domain/validation/rules";
import { testContext } from "../../support/domain";

let registry: CommandRegistry;
let editor: EditorStore;
let ui: UiStore;
let settings: SettingsStore;
let calls: string[];
let saves: boolean[];
let removeListener: () => void;

const controller = (): CanvasController => ({
  zoomIn: () => calls.push("zoomIn"),
  zoomOut: () => calls.push("zoomOut"),
  zoomReset: () => calls.push("zoomReset"),
  fitView: () => calls.push("fitView"),
  panBy: () => calls.push("pan"),
  autoLayout: async () => void calls.push("layout"),
  focusTable: (id) => calls.push(`focus ${id}`),
});

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  registry = createCommandRegistry();
  editor = createEditorStore({ ids: testContext().ids, engine: createDefaultValidationEngine() });
  ui = createUiStore();
  settings = createSettingsStore();
  calls = [];
  saves = [];
  registerAppCommands({
    registry,
    editor,
    ui,
    settings,
    fileActions: {
      newModel: async () => {},
      open: async () => {},
      save: async (saveAs) => void saves.push(saveAs),
    },
    sqlExport: { generate: async () => {} },
  });
  setCanvasController(controller());
  editor.getState().dispatch(createTable({ name: "customer" }));
  const tableId = editor.getState().model.schema.tables[0]!.id;
  document.body.innerHTML = `
    <main data-region="canvas" tabindex="-1">
      <div role="group" aria-label="Table customer" tabindex="0" data-table-id="${tableId}"></div>
    </main>
    <aside data-region="properties" tabindex="-1">
      <input aria-label="Table name" id="name" />
    </aside>`;
  const dispatcher = createShortcutDispatcher({ registry, settings });
  const onKeyDown = (event: KeyboardEvent) => void dispatcher.handleKeyDown(event);
  document.addEventListener("keydown", onKeyDown);
  removeListener = () => document.removeEventListener("keydown", onKeyDown);
});

afterEach(() => {
  removeListener();
  setCanvasController(null);
  vi.unstubAllGlobals();
});

const table = () => document.querySelector<HTMLElement>("[data-table-id]")!;
const input = () => document.getElementById("name") as HTMLInputElement;
const tableCount = () => editor.getState().model.schema.tables.length;
const columnCount = () =>
  editor.getState().model.schema.tables.reduce((n, t) => n + t.columns.length, 0);
const mod = "{Control>}";
const modUp = "{/Control}";

describe("the app's command set", () => {
  it("registers every command ID from contracts/ui-commands.md (T098 audit)", () => {
    const registered = registry.list().map((c) => c.id);
    expect([...registered].sort()).toEqual([...COMMAND_IDS].sort());
  });

  it("registers the single-character shortcuts listed in the contract", () => {
    const shortcutsOf = (id: (typeof COMMAND_IDS)[number]) => registry.get(id)?.shortcuts;
    expect(shortcutsOf("table.create")).toContain("T");
    expect(shortcutsOf("column.add")).toContain("C");
    expect(shortcutsOf("fk.create")).toContain("R");
    expect(shortcutsOf("canvas.zoomIn")).toContain("+");
    expect(shortcutsOf("canvas.zoomOut")).toContain("-");
    expect(shortcutsOf("canvas.zoomReset")).toContain("0");
    expect(shortcutsOf("help.shortcuts")).toEqual(["?"]);
    expect(shortcutsOf("palette.open")).toEqual(["Mod+K"]);
  });
});

describe("single-character shortcuts (FR-093)", () => {
  it("fire while the canvas has focus", async () => {
    const user = userEvent.setup();
    table().focus();
    await user.keyboard("c");
    expect(columnCount()).toBe(1);
    table().focus();
    await user.keyboard("r");
    expect(ui.getState().relationship).not.toBeNull();
    ui.getState().closeRelationship();
    table().focus();
    await user.keyboard("+-0");
    expect(calls).toEqual(["zoomIn", "zoomOut", "zoomReset"]);
    await user.keyboard("?");
    expect(ui.getState().shortcutsOpen).toBe(true);
    ui.getState().setShortcutsOpen(false);
    table().focus();
    await user.keyboard("t");
    expect(tableCount()).toBe(2);
  });

  it("do nothing outside the canvas, and typing T in a field inserts the letter", async () => {
    const user = userEvent.setup();
    await user.click(input());
    await user.keyboard("Tc?r+");
    expect(input().value).toBe("Tc?r+");
    expect(tableCount()).toBe(1);
    expect(columnCount()).toBe(0);
    expect(ui.getState().shortcutsOpen).toBe(false);
    expect(ui.getState().relationship).toBeNull();
    expect(calls).toEqual([]);

    document.body.focus();
    await user.keyboard("t");
    expect(tableCount()).toBe(1);
  });

  it("are all disabled by turning off settings.singleKeyShortcuts, and only those", async () => {
    const user = userEvent.setup();
    expect(registry.run("settings.singleKeyShortcuts")).toBe(true);
    expect(settings.getState().singleKeyShortcuts).toBe(false);

    table().focus();
    await user.keyboard("tcr+-0?");
    expect(tableCount()).toBe(1);
    expect(columnCount()).toBe(0);
    expect(calls).toEqual([]);
    expect(ui.getState().shortcutsOpen).toBe(false);

    // Modifier shortcuts and non-character keys keep working on the canvas.
    await user.keyboard(`${mod}s${modUp}`);
    expect(saves).toEqual([false]);
    await user.keyboard(`${mod}k${modUp}`);
    expect(ui.getState().paletteOpen).toBe(true);
    ui.getState().setPaletteOpen(false);
    table().focus();
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    const id = table().dataset.tableId!;
    expect(editor.getState().model.layout.tables[id]?.x).toBe(96 + 16);

    registry.run("settings.singleKeyShortcuts");
    expect(settings.getState().singleKeyShortcuts).toBe(true);
  });
});

describe("modifier shortcuts and the palette", () => {
  it("work from a text field as well as from the canvas", async () => {
    const user = userEvent.setup();
    await user.click(input());
    await user.keyboard(`${mod}k${modUp}`);
    expect(ui.getState().paletteOpen).toBe(true);
    ui.getState().setPaletteOpen(false);
    await user.keyboard(`${mod}{Shift>}s{/Shift}${modUp}`);
    expect(saves).toEqual([true]);
    table().focus();
    await user.keyboard(`${mod}k${modUp}`);
    expect(ui.getState().paletteOpen).toBe(true);
  });
});

describe("aria-keyshortcuts values (FR-092)", () => {
  it("spell shortcuts with ARIA key names for the current platform", () => {
    expect(ariaKeyShortcuts(["Mod+S"], "other")).toBe("Control+S");
    expect(ariaKeyShortcuts(["Mod+S"], "mac")).toBe("Meta+S");
    expect(ariaKeyShortcuts(["Mod+Shift+S"], "other")).toBe("Control+Shift+S");
    expect(ariaKeyShortcuts(["+", "="], "other")).toBe("Plus =");
    expect(ariaKeyShortcuts(["Alt+ArrowUp", "?"], "other")).toBe("Alt+ArrowUp ?");
    expect(ariaKeyShortcuts(["Shift+1"], "other")).toBe("Shift+1");
    expect(ariaKeyShortcuts([], "other")).toBeUndefined();
  });
});
