/**
 * T030 — command registry, shortcut parsing/matching, dispatcher, session settings
 * (FR-090, FR-092, FR-093, WCAG 2.1.4). US6 (T092) extends these tests.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COMMAND_IDS, createCommandRegistry } from "@/app/commands";
import { createSettingsStore } from "@/app/settings";
import {
  createShortcutDispatcher,
  formatShortcut,
  isCharacterShortcut,
  matchesShortcut,
  parseShortcut,
} from "@/app/shortcuts";

function key(init: KeyboardEventInit & { target?: Element }): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  if (init.target) Object.defineProperty(event, "target", { value: init.target });
  return event;
}

describe("command IDs", () => {
  it("include every command in contracts/ui-commands.md", () => {
    for (const id of [
      "model.new",
      "model.open",
      "model.save",
      "model.saveAs",
      "table.create",
      "table.rename",
      "table.delete",
      "table.move",
      "column.add",
      "fk.create",
      "canvas.focusNext",
      "region.next",
      "region.prev",
      "settings.singleKeyShortcuts",
      "layout.auto",
      "validation.focusIssue",
      "help.shortcuts",
    ]) {
      expect(COMMAND_IDS).toContain(id);
    }
  });
});

describe("command registry", () => {
  it("registers, lists, and runs commands; rejects duplicates and unknown IDs", () => {
    const registry = createCommandRegistry();
    const run = vi.fn();
    registry.register({
      id: "table.create",
      title: "Create table",
      shortcuts: ["T"],
      scope: "canvas",
      run,
    });
    expect(registry.get("table.create")?.title).toBe("Create table");
    expect(registry.list().map((c) => c.id)).toEqual(["table.create"]);
    expect(registry.run("table.create")).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    expect(() =>
      registry.register({ id: "table.create", title: "x", shortcuts: [], scope: "global", run }),
    ).toThrow(/already registered/);
    expect(registry.run("model.save")).toBe(false);
  });

  it("does not run disabled commands", () => {
    const registry = createCommandRegistry();
    const run = vi.fn();
    registry.register({
      id: "model.save",
      title: "Save",
      shortcuts: ["Mod+S"],
      scope: "global",
      run,
      isEnabled: () => false,
    });
    expect(registry.run("model.save")).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("returns an unsubscribe function from register", () => {
    const registry = createCommandRegistry();
    const off = registry.register({
      id: "help.shortcuts",
      title: "Shortcuts",
      shortcuts: ["?"],
      scope: "global",
      run: () => {},
    });
    off();
    expect(registry.get("help.shortcuts")).toBeUndefined();
  });
});

describe("shortcut parsing and matching", () => {
  it("parses modifiers and keys, including the literal + key", () => {
    expect(parseShortcut("Mod+Shift+S")).toEqual({ key: "s", mod: true, shift: true, alt: false });
    expect(parseShortcut("+")).toEqual({ key: "+", mod: false, shift: false, alt: false });
    expect(parseShortcut("Mod++")).toEqual({ key: "+", mod: true, shift: false, alt: false });
    expect(parseShortcut("Alt+ArrowUp")).toEqual({
      key: "arrowup",
      mod: false,
      shift: false,
      alt: true,
    });
  });

  it("matches Ctrl or Cmd for Mod, and requires exact modifiers", () => {
    const save = parseShortcut("Mod+S");
    expect(matchesShortcut(key({ key: "s", ctrlKey: true }), save)).toBe(true);
    expect(matchesShortcut(key({ key: "s", metaKey: true }), save)).toBe(true);
    expect(matchesShortcut(key({ key: "s" }), save)).toBe(false);
    expect(matchesShortcut(key({ key: "S", ctrlKey: true, shiftKey: true }), save)).toBe(false);
  });

  it("matches letters case-insensitively and Shift+digit by physical key", () => {
    expect(matchesShortcut(key({ key: "t" }), parseShortcut("T"))).toBe(true);
    expect(matchesShortcut(key({ key: "L", shiftKey: true }), parseShortcut("Shift+L"))).toBe(true);
    expect(
      matchesShortcut(key({ key: "!", code: "Digit1", shiftKey: true }), parseShortcut("Shift+1")),
    ).toBe(true);
  });

  it("ignores the Shift needed to type symbols such as ? and +", () => {
    expect(matchesShortcut(key({ key: "?", shiftKey: true }), parseShortcut("?"))).toBe(true);
    expect(matchesShortcut(key({ key: "+", shiftKey: true }), parseShortcut("+"))).toBe(true);
  });

  it("classifies character shortcuts (WCAG 2.1.4) and formats for display", () => {
    expect(isCharacterShortcut(parseShortcut("T"))).toBe(true);
    expect(isCharacterShortcut(parseShortcut("Shift+L"))).toBe(true);
    expect(isCharacterShortcut(parseShortcut("?"))).toBe(true);
    expect(isCharacterShortcut(parseShortcut("Mod+S"))).toBe(false);
    expect(isCharacterShortcut(parseShortcut("Delete"))).toBe(false);
    expect(isCharacterShortcut(parseShortcut("F2"))).toBe(false);
    expect(formatShortcut("Mod+Shift+S", "mac")).toBe("⌘⇧S");
    expect(formatShortcut("Mod+Shift+S", "other")).toBe("Ctrl+Shift+S");
    expect(formatShortcut("Alt+ArrowUp", "other")).toBe("Alt+↑");
  });
});

describe("shortcut dispatcher", () => {
  let canvas: HTMLElement;
  let input: HTMLInputElement;
  let outside: HTMLElement;
  const runs: string[] = [];

  beforeEach(() => {
    runs.length = 0;
    document.body.innerHTML = `
      <div data-region="canvas"><div id="node" tabindex="0"></div></div>
      <input id="name" />
      <button id="outside">x</button>`;
    canvas = document.getElementById("node") as HTMLElement;
    input = document.getElementById("name") as HTMLInputElement;
    outside = document.getElementById("outside") as HTMLElement;
  });

  function setup() {
    const registry = createCommandRegistry();
    const settings = createSettingsStore();
    const add = (id: (typeof COMMAND_IDS)[number], shortcut: string, scope: "global" | "canvas") =>
      registry.register({ id, title: id, shortcuts: [shortcut], scope, run: () => runs.push(id) });
    add("table.create", "T", "canvas");
    add("model.save", "Mod+S", "global");
    add("table.delete", "Delete", "canvas");
    add("help.shortcuts", "?", "global");
    add("table.rename", "F2", "canvas");
    const dispatcher = createShortcutDispatcher({ registry, settings });
    return { dispatcher, settings };
  }

  it("fires single-character shortcuts only while the canvas has focus", () => {
    const { dispatcher } = setup();
    expect(dispatcher.handleKeyDown(key({ key: "t", target: canvas }))).toBe(true);
    expect(dispatcher.handleKeyDown(key({ key: "t", target: outside }))).toBe(false);
    expect(dispatcher.handleKeyDown(key({ key: "?", shiftKey: true, target: outside }))).toBe(
      false,
    );
    expect(runs).toEqual(["table.create"]);
  });

  it("never fires single-character shortcuts while typing in a field", () => {
    const { dispatcher } = setup();
    const event = key({ key: "t", target: input });
    expect(dispatcher.handleKeyDown(event)).toBe(false);
    expect(event.defaultPrevented).toBe(false);
    expect(runs).toEqual([]);
  });

  it("lets single-character shortcuts be turned off; modifier shortcuts keep working", () => {
    const { dispatcher, settings } = setup();
    settings.getState().setSingleKeyShortcuts(false);
    expect(dispatcher.handleKeyDown(key({ key: "t", target: canvas }))).toBe(false);
    expect(dispatcher.handleKeyDown(key({ key: "s", ctrlKey: true, target: canvas }))).toBe(true);
    expect(runs).toEqual(["model.save"]);
  });

  it("runs modifier shortcuts everywhere, including in inputs, and prevents the browser default", () => {
    const { dispatcher } = setup();
    const event = key({ key: "s", ctrlKey: true, target: input });
    expect(dispatcher.handleKeyDown(event)).toBe(true);
    expect(event.defaultPrevented).toBe(true);
  });

  it("does not steal keys that edit text (Delete) inside inputs; F-keys still work in canvas scope", () => {
    const { dispatcher } = setup();
    expect(dispatcher.handleKeyDown(key({ key: "Delete", target: input }))).toBe(false);
    expect(dispatcher.handleKeyDown(key({ key: "Delete", target: canvas }))).toBe(true);
    expect(dispatcher.handleKeyDown(key({ key: "F2", target: outside }))).toBe(false);
    expect(dispatcher.handleKeyDown(key({ key: "F2", target: canvas }))).toBe(true);
    expect(runs).toEqual(["table.delete", "table.rename"]);
  });
});

describe("settings", () => {
  it("defaults to single-key shortcuts on, for this session only", () => {
    expect(createSettingsStore().getState().singleKeyShortcuts).toBe(true);
  });
});

describe("Alt+arrow shortcuts and matched-shortcut context (T054 column.reorder)", () => {
  it("fire inside inputs (they do not edit text) and tell the command which shortcut matched", () => {
    document.body.innerHTML = `<div data-column-id="col_X"><input id="f" /></div>`;
    const input = document.getElementById("f") as HTMLInputElement;
    const registry = createCommandRegistry();
    const seen: Array<string | undefined> = [];
    registry.register({
      id: "column.reorder",
      title: "Move column",
      shortcuts: ["Alt+ArrowUp", "Alt+ArrowDown"],
      scope: "global",
      run: (context) => seen.push(context?.shortcut),
    });
    const dispatcher = createShortcutDispatcher({ registry, settings: createSettingsStore() });
    expect(dispatcher.handleKeyDown(key({ key: "ArrowDown", altKey: true, target: input }))).toBe(
      true,
    );
    expect(dispatcher.handleKeyDown(key({ key: "ArrowUp", altKey: true, target: input }))).toBe(
      true,
    );
    expect(seen).toEqual(["Alt+ArrowDown", "Alt+ArrowUp"]);
  });

  it("still blocks Alt+letter inside inputs (it can type characters on some layouts)", () => {
    document.body.innerHTML = `<input id="f" />`;
    const input = document.getElementById("f") as HTMLInputElement;
    const registry = createCommandRegistry();
    registry.register({
      id: "help.shortcuts",
      title: "x",
      shortcuts: ["Alt+H"],
      scope: "global",
      run: () => {},
    });
    const dispatcher = createShortcutDispatcher({ registry, settings: createSettingsStore() });
    expect(dispatcher.handleKeyDown(key({ key: "h", altKey: true, target: input }))).toBe(false);
  });
});
