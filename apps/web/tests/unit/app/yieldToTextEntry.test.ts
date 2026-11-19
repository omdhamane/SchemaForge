/**
 * T008 (feature 006; FR-014, research R3): a command with `yieldToTextEntry` leaves its shortcut
 * to the browser while focus is in an editable element (the field's own text undo), and runs
 * everywhere else. Every other Mod shortcut keeps working in text fields (Mod+S while typing).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createCommandRegistry, type CommandRegistry } from "@/app/commands";
import { createSettingsStore } from "@/app/settings";
import { createShortcutDispatcher } from "@/app/shortcuts";

let registry: CommandRegistry;
let undo: Mock<() => void>;
let save: Mock<() => void>;
let remove: () => void;

const press = (target: Element, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  registry = createCommandRegistry();
  undo = vi.fn<() => void>();
  save = vi.fn<() => void>();
  registry.register({
    id: "model.undo",
    title: "Undo",
    shortcuts: ["Mod+Z"],
    scope: "global",
    yieldToTextEntry: true,
    run: undo,
  });
  registry.register({
    id: "model.save",
    title: "Save",
    shortcuts: ["Mod+S"],
    scope: "global",
    run: save,
  });
  const dispatcher = createShortcutDispatcher({ registry, settings: createSettingsStore() });
  const listener = (event: KeyboardEvent) => void dispatcher.handleKeyDown(event);
  document.addEventListener("keydown", listener);
  remove = () => document.removeEventListener("keydown", listener);
  document.body.innerHTML = `
    <main data-region="canvas" tabindex="-1"><div id="table" tabindex="0"></div></main>
    <input id="name" /><textarea id="notes"></textarea><div id="rich" contenteditable="true"></div>`;
});

afterEach(() => remove());

describe("yieldToTextEntry", () => {
  it("runs outside text fields", () => {
    const event = press(document.getElementById("table")!, { key: "z", ctrlKey: true });
    expect(undo).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(true);
  });

  it.each(["name", "notes", "rich"])("leaves Mod+Z to the field in #%s", (id) => {
    const event = press(document.getElementById(id)!, { key: "z", ctrlKey: true });
    expect(undo).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("doesn't change other Mod shortcuts: Mod+S still saves while typing", () => {
    press(document.getElementById("name")!, { key: "s", ctrlKey: true });
    expect(save).toHaveBeenCalledOnce();
  });
});
