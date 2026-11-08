/** T084 — validation.openPanel and validation.focusIssue (contracts/ui-commands.md). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCommandRegistry, type CommandRegistry } from "@/app/commands";
import { registerViewCommands } from "@/app/registerViewCommands";
import { createEditorStore, type EditorStore } from "@/app/store";
import { createUiStore, type UiStore } from "@/app/ui";
import { addColumn } from "@/domain/commands/columnCommands";
import { createTable } from "@/domain/commands/tableCommands";
import { createDefaultValidationEngine } from "@/domain/validation/rules";
import { testContext } from "../../support/domain";

let editor: EditorStore;
let ui: UiStore;
let registry: CommandRegistry;
const frame = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  editor = createEditorStore({ ids: testContext().ids, engine: createDefaultValidationEngine() });
  ui = createUiStore();
  registry = createCommandRegistry();
  registerViewCommands(registry, editor, ui);
  document.body.innerHTML = "";
});
afterEach(() => vi.unstubAllGlobals());

describe("validation.openPanel", () => {
  it("is Ctrl/Cmd+Shift+M, opens the panel, and focuses the first issue", async () => {
    expect(registry.get("validation.openPanel")?.shortcuts).toEqual(["Mod+Shift+M"]);
    document.body.innerHTML = `<section data-region="issues" tabindex="-1"><button data-issue-index="0" id="first">x</button></section>`;
    registry.run("validation.openPanel");
    expect(ui.getState().issuesOpen).toBe(true);
    await frame();
    await frame();
    expect(document.activeElement?.id).toBe("first");
  });

  it("focuses the panel itself when there are no issues", async () => {
    document.body.innerHTML = `<section id="panel" data-region="issues" tabindex="-1"></section>`;
    registry.run("validation.openPanel");
    await frame();
    await frame();
    expect(document.activeElement?.id).toBe("panel");
  });
});

describe("validation.focusIssue", () => {
  it("is Enter, enabled only on a focused issue, and activates that issue", async () => {
    editor.getState().dispatch(createTable({ name: "orders" }));
    const tableId = editor.getState().model.schema.tables[0]!.id;
    editor.getState().dispatch(addColumn(tableId, { name: "id", dataType: "bigint" }));
    const issue = editor.getState().issues[0]!; // SF-V012: no primary key
    expect(registry.get("validation.focusIssue")?.shortcuts).toEqual(["Enter"]);
    expect(registry.run("validation.focusIssue")).toBe(false);

    document.body.innerHTML = `<button data-issue-index="0" id="i">x</button>`;
    (document.getElementById("i") as HTMLElement).focus();
    expect(registry.run("validation.focusIssue")).toBe(true);
    expect(editor.getState().selection).toEqual({ kind: issue.targetKind, id: issue.targetId });
    expect(ui.getState().reveal?.tableId).toBe(tableId);
  });

  it("unregisters both commands", () => {
    const local = createCommandRegistry();
    const off = registerViewCommands(local, editor, ui);
    off();
    expect(local.list()).toEqual([]);
  });
});

describe("canvas commands (T091)", () => {
  it("register the shortcuts from contracts/ui-commands.md with the right scope", () => {
    const shortcuts = (id: Parameters<CommandRegistry["get"]>[0]) => [
      registry.get(id)?.shortcuts,
      registry.get(id)?.scope,
    ];
    expect(shortcuts("layout.auto")).toEqual([["Shift+L"], "global"]);
    expect(shortcuts("canvas.zoomIn")).toEqual([["+", "="], "canvas"]);
    expect(shortcuts("canvas.zoomOut")).toEqual([["-"], "canvas"]);
    expect(shortcuts("canvas.zoomReset")).toEqual([["0"], "canvas"]);
    expect(shortcuts("canvas.fitView")).toEqual([["Shift+1"], "canvas"]);
    expect(shortcuts("canvas.pan")).toEqual([
      ["Mod+ArrowLeft", "Mod+ArrowRight", "Mod+ArrowUp", "Mod+ArrowDown"],
      "canvas",
    ]);
  });

  it("are disabled without a mounted canvas, and drive the canvas controller when one is mounted", async () => {
    const { setCanvasController } = await import("@/app/canvasController");
    expect(registry.run("canvas.fitView")).toBe(false);
    const calls: string[] = [];
    setCanvasController({
      zoomIn: () => calls.push("in"),
      zoomOut: () => calls.push("out"),
      zoomReset: () => calls.push("reset"),
      fitView: () => calls.push("fit"),
      panBy: (dx, dy) => calls.push(`pan ${dx} ${dy}`),
      autoLayout: async () => void calls.push("layout"),
      focusTable: () => {},
    });
    for (const id of [
      "canvas.zoomIn",
      "canvas.zoomOut",
      "canvas.zoomReset",
      "canvas.fitView",
      "layout.auto",
    ] as const) {
      expect(registry.run(id)).toBe(true);
    }
    registry.get("canvas.pan")!.run({ shortcut: "Mod+ArrowLeft" });
    registry.get("canvas.pan")!.run({ shortcut: "Mod+ArrowDown" });
    registry.get("canvas.pan")!.run({});
    expect(calls).toEqual([
      "in",
      "out",
      "reset",
      "fit",
      "layout",
      "pan 96 0",
      "pan 0 -96",
      "pan 0 0",
    ]);
    setCanvasController(null);
  });

  it("shows an actionable message when auto-layout fails (Definition of Done X.5)", async () => {
    const { setCanvasController } = await import("@/app/canvasController");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    setCanvasController({
      zoomIn() {},
      zoomOut() {},
      zoomReset() {},
      fitView() {},
      panBy() {},
      autoLayout: () => Promise.reject(new Error("elk")),
      focusTable() {},
    });
    registry.run("layout.auto");
    await frame();
    expect(ui.getState().alert).toEqual({
      title: "Auto-layout failed",
      message: "Auto-layout could not finish. Your diagram was not changed.",
    });
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
    setCanvasController(null);
  });
});
