/**
 * T093 — canvas keyboard model (FR-061, FR-090, US-6 #3–#4, contracts/ui-commands.md): one Tab
 * stop with a roving tabindex; arrows and Home/End move focus in stable order (lowercase name, then
 * exact name, then ID); Shift+Arrow moves the focused table one 16 px step and
 * Ctrl/Cmd+Shift+Arrow four steps; the focused table is scrolled into view (WCAG 2.4.11).
 */
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerCanvasKeyboardCommands } from "@/app/canvasKeyboard";
import { createCommandRegistry } from "@/app/commands";
import { createSettingsStore } from "@/app/settings";
import { createShortcutDispatcher } from "@/app/shortcuts";
import { EditorStoreProvider, createEditorStore, type EditorStore } from "@/app/store";
import { SchemaCanvas } from "@/components/canvas/SchemaCanvas";
import { createIdFactory } from "@/domain/ids";
import { deepFreeze, emptyModel, type Model } from "@/domain/model";
import { createValidationEngine } from "@/domain/validation/engine";

const ID = (n: number) => `tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F${String(n).padStart(2, "0")}`;

/** Tables named so that creation order, case, and IDs all disagree with the focus order. */
function model(far = false): Model {
  const base = emptyModel();
  const names: Array<[number, string, number, number]> = [
    [1, "Order", 96, 64],
    [2, "customer", 400, 64],
    [3, "address", 96, 400],
    [5, "item", 400, 400],
    [4, "item", far ? 6000 : 700, far ? 4000 : 64],
  ];
  return deepFreeze({
    ...base,
    schema: {
      tables: names.map(([n, name]) => ({
        id: ID(n),
        name,
        columns: [],
        primaryKey: null,
        uniqueConstraints: [],
        indexes: [],
      })),
      foreignKeys: [],
    },
    layout: {
      tables: Object.fromEntries(names.map(([n, , x, y]) => [ID(n), { x, y }])),
      viewport: base.layout.viewport,
    },
  });
}

let store: EditorStore;
let removeListener: () => void;

function renderCanvas(m: Model) {
  store = createEditorStore({ ids: createIdFactory(), engine: createValidationEngine() });
  act(() => store.getState().load(m));
  const registry = createCommandRegistry();
  registerCanvasKeyboardCommands(registry, store);
  const dispatcher = createShortcutDispatcher({ registry, settings: createSettingsStore() });
  const onKeyDown = (event: KeyboardEvent) => void dispatcher.handleKeyDown(event);
  document.addEventListener("keydown", onKeyDown);
  removeListener = () => document.removeEventListener("keydown", onKeyDown);
  render(
    <EditorStoreProvider store={store}>
      <button type="button">before</button>
      <main data-region="canvas" tabIndex={-1} aria-label="Schema canvas">
        <div style={{ width: 1000, height: 800 }}>
          <SchemaCanvas />
        </div>
      </main>
      <button type="button">after</button>
    </EditorStoreProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
});
afterEach(() => {
  removeListener();
  vi.unstubAllGlobals();
});

const canvasRegion = () => screen.getByRole("main", { name: "Schema canvas" });
const focusedId = () => (document.activeElement as HTMLElement | null)?.dataset.tableId;
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));
const position = (n: number) => store.getState().model.layout.tables[ID(n)];

/** Elements a Tab key press can land on inside `root`. */
function tabbable(root: Element): Element[] {
  return [
    ...root.querySelectorAll<HTMLElement>(
      "a[href], button, input, select, textarea, [tabindex], [contenteditable='true']",
    ),
  ].filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled);
}

describe("the canvas is one Tab stop (roving tabindex)", () => {
  it("has exactly one tabbable element: the first table in stable order", () => {
    renderCanvas(model());
    const stops = tabbable(canvasRegion());
    expect(stops).toHaveLength(1);
    expect((stops[0] as HTMLElement).dataset.tableId).toBe(ID(3)); // "address"
    const others = canvasRegion().querySelectorAll('[data-table-id][tabindex="-1"]');
    expect(others).toHaveLength(4);
  });

  it("leaves the canvas with one Tab and comes back with one Shift+Tab", async () => {
    renderCanvas(model());
    const user = userEvent.setup();
    screen.getByRole("button", { name: "before" }).focus();
    await user.tab();
    expect(focusedId()).toBe(ID(3));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "after" }));
    await user.tab({ shift: true });
    expect(focusedId()).toBe(ID(3));
  });
});

describe("arrow keys and Home/End move focus in stable order", () => {
  it("→/↓ next, ←/↑ previous, Home first, End last; tabindex follows focus", async () => {
    renderCanvas(model());
    const user = userEvent.setup();
    canvasRegion().querySelector<HTMLElement>('[tabindex="0"]')!.focus();
    // Order: address(3), customer(2), item(4), item(5), Order(1).
    const seen: Array<string | undefined> = [];
    for (const key of ["{ArrowRight}", "{ArrowDown}", "{ArrowRight}", "{ArrowRight}"]) {
      await user.keyboard(key);
      await tick();
      seen.push(focusedId());
    }
    expect(seen).toEqual([ID(2), ID(4), ID(5), ID(1)]);
    await user.keyboard("{ArrowRight}"); // stays on the last table
    await tick();
    expect(focusedId()).toBe(ID(1));
    await user.keyboard("{ArrowLeft}");
    await tick();
    expect(focusedId()).toBe(ID(5));
    await user.keyboard("{ArrowUp}");
    await tick();
    expect(focusedId()).toBe(ID(4));
    await user.keyboard("{Home}");
    await tick();
    expect(focusedId()).toBe(ID(3));
    await user.keyboard("{End}");
    await tick();
    expect(focusedId()).toBe(ID(1));

    const stops = tabbable(canvasRegion());
    expect(stops).toHaveLength(1);
    expect((stops[0] as HTMLElement).dataset.tableId).toBe(ID(1));
    expect(store.getState().selection).toEqual({ kind: "table", id: ID(1) });
  });
});

describe("Shift+Arrow moves the focused table", () => {
  it("one 16 px step per press; Ctrl/Cmd+Shift+Arrow moves four steps", async () => {
    renderCanvas(model());
    const user = userEvent.setup();
    canvasRegion().querySelector<HTMLElement>('[tabindex="0"]')!.focus(); // address at 96,400
    const revision = store.getState().revision;
    await user.keyboard("{Shift>}{ArrowRight}{ArrowRight}{ArrowUp}{/Shift}");
    expect(position(3)).toEqual({ x: 128, y: 384 });
    expect(store.getState().revision).toBe(revision + 3);
    await user.keyboard("{Control>}{Shift>}{ArrowDown}{/Shift}{/Control}");
    expect(position(3)).toEqual({ x: 128, y: 448 });
    await user.keyboard("{Meta>}{Shift>}{ArrowLeft}{/Shift}{/Meta}");
    expect(position(3)).toEqual({ x: 64, y: 448 });
    await tick();
    expect(focusedId()).toBe(ID(3));
    expect(position(1)).toEqual({ x: 96, y: 64 }); // other tables untouched
  });
});

describe("the focused table is scrolled into view (WCAG 2.4.11)", () => {
  it("pans to an off-screen table reached with the keyboard and focuses it", async () => {
    renderCanvas(model(true));
    const user = userEvent.setup();
    const transform = () =>
      document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "";
    canvasRegion().querySelector<HTMLElement>('[tabindex="0"]')!.focus();
    const before = transform();
    // address, customer, item(4, far away)
    await user.keyboard("{ArrowRight}{ArrowRight}");
    await tick();
    await tick();
    expect(transform()).not.toBe(before);
    expect(transform()).toMatch(/translate\(-\d/);
    expect(focusedId()).toBe(ID(4));
  });
});
