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
