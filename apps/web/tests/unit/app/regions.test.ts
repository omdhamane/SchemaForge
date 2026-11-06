/** T033 — F6 / Shift+F6 region cycling (US-6 #4, ui-commands.md `region.next/prev`). */
import { beforeEach, describe, expect, it } from "vitest";
import { REGION_ORDER, cycleRegion, currentRegion } from "@/app/regions";

beforeEach(() => {
  document.body.innerHTML = `
    <header data-region="header" tabindex="-1"><button id="save">Save</button></header>
    <aside data-region="modeling-tools" tabindex="-1"><button id="tool">Table</button></aside>
    <main data-region="canvas" tabindex="-1"><div id="node" tabindex="0" data-region-focus></div></main>
    <aside data-region="properties" tabindex="-1"><input id="prop" /></aside>`;
});

const active = () =>
  (document.activeElement as HTMLElement | null)?.id ||
  document.activeElement?.getAttribute("data-region");

describe("region cycling", () => {
  it("orders regions header → Modeling Tools → canvas → Properties → issues list", () => {
    expect(REGION_ORDER).toEqual(["header", "modeling-tools", "canvas", "properties", "issues"]);
  });

  it("moves forward and wraps, skipping regions that are not on the page", () => {
    (document.getElementById("save") as HTMLElement).focus();
    expect(currentRegion()).toBe("header");
    cycleRegion(1);
    expect(currentRegion()).toBe("modeling-tools");
    cycleRegion(1);
    expect(active()).toBe("node"); // canvas focuses its roving tab stop
    cycleRegion(1);
    expect(currentRegion()).toBe("properties");
    cycleRegion(1); // no issues region rendered → wraps to header
    expect(currentRegion()).toBe("header");
  });

  it("moves backward with wrap-around", () => {
    (document.getElementById("save") as HTMLElement).focus();
    cycleRegion(-1);
    expect(currentRegion()).toBe("properties");
  });

  it("starts from the first region when focus is outside every region", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    cycleRegion(1);
    expect(currentRegion()).toBe("header");
  });
});

describe("region.next / region.prev commands (F6, Shift+F6)", () => {
  it("are registered as global F6 shortcuts that work even inside inputs", async () => {
    const { createCommandRegistry } = await import("@/app/commands");
    const { createSettingsStore } = await import("@/app/settings");
    const { createShortcutDispatcher } = await import("@/app/shortcuts");
    const { registerCoreCommands } = await import("@/app/registerCoreCommands");

    const registry = createCommandRegistry();
    const off = registerCoreCommands(registry);
    const dispatcher = createShortcutDispatcher({ registry, settings: createSettingsStore() });

    const input = document.getElementById("prop") as HTMLInputElement;
    input.focus();
    const f6 = new KeyboardEvent("keydown", { key: "F6", bubbles: true, cancelable: true });
    Object.defineProperty(f6, "target", { value: input });
    expect(dispatcher.handleKeyDown(f6)).toBe(true);
    expect(currentRegion()).toBe("header"); // properties → (no issues) → header

    const shiftF6 = new KeyboardEvent("keydown", {
      key: "F6",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(shiftF6, "target", { value: document.activeElement });
    expect(dispatcher.handleKeyDown(shiftF6)).toBe(true);
    expect(currentRegion()).toBe("properties");

    off();
    expect(registry.get("region.next")).toBeUndefined();
  });
});
