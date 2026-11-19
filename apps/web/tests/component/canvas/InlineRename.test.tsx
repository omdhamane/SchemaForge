/**
 * T029 (feature 006; FR-016, FR-017, FR-020): renaming tables and columns in place on the canvas.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commandRegistry } from "@/app/commands";
import { registerModelCommands } from "@/app/registerModelCommands";
import { createSettingsStore } from "@/app/settings";
import { createShortcutDispatcher } from "@/app/shortcuts";
import { createEditorStore, EditorStoreProvider, type EditorStore } from "@/app/store";
import { uiStore } from "@/app/ui";
import { SchemaCanvas } from "@/components/canvas/SchemaCanvas";
import { startModel } from "../../support/historySteps";

let store: EditorStore;
let cleanup: () => void;

const table = (name: string) => screen.getByRole("group", { name: new RegExp(`^Table ${name},`) });
const names = () => store.getState().model.schema.tables.map((t) => t.name);
const columnRow = (column: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-canvas-column-id]")].find((row) =>
    row.textContent?.includes(column),
  )!;

beforeEach(() => {
  store = createEditorStore({ model: startModel() });
  uiStore.setState({ inlineEdit: null });
  const off = registerModelCommands(commandRegistry, store, uiStore);
  const dispatcher = createShortcutDispatcher({
    registry: commandRegistry,
    settings: createSettingsStore(),
  });
  const listener = (event: KeyboardEvent) => void dispatcher.handleKeyDown(event);
  window.addEventListener("keydown", listener);
  cleanup = () => {
    off();
    window.removeEventListener("keydown", listener);
  };
  render(
    <EditorStoreProvider store={store}>
      <main data-region="canvas">
        <SchemaCanvas />
      </main>
    </EditorStoreProvider>,
  );
});

afterEach(async () => {
  cleanup();
  // Let pending focus moves (animation frames) run before the test environment goes away.
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
});

describe("in-place renaming", () => {
  it("double-click on a table's name starts editing; Enter commits as one history entry", async () => {
    fireEvent.doubleClick(screen.getByText("customer"));
    const field = screen.getByRole("textbox", { name: "Table name" });
    expect(field).toHaveFocus();
    await userEvent.clear(field);
    await userEvent.type(field, "client{Enter}");
    expect(names()).toContain("client");
    expect(store.getState().past).toHaveLength(1);
    expect(screen.queryByRole("textbox", { name: "Table name" })).toBeNull();
    await waitFor(() => expect(table("client")).toHaveFocus());
  });

  it("F2 on a focused table starts editing in place", async () => {
    act(() => table("order").focus());
    await userEvent.keyboard("{F2}");
    expect(await screen.findByRole("textbox", { name: "Table name" })).toHaveValue("order");
  });

  it("F2 on a focused column starts editing that column", async () => {
    act(() => columnRow("customer_id").focus());
    await userEvent.keyboard("{F2}");
    expect(await screen.findByRole("textbox", { name: "Column name of order" })).toHaveValue(
      "customer_id",
    );
  });

  it("Escape restores the name and returns focus", async () => {
    fireEvent.doubleClick(screen.getByText("customer"));
    const field = screen.getByRole("textbox", { name: "Table name" });
    await userEvent.type(field, "xyz{Escape}");
    expect(names()).toContain("customer");
    expect(store.getState().past).toHaveLength(0);
    await waitFor(() => expect(table("customer")).toHaveFocus());
  });

  it("leaving the field commits", async () => {
    fireEvent.doubleClick(screen.getByText("customer"));
    const field = screen.getByRole("textbox", { name: "Table name" });
    await userEvent.clear(field);
    await userEvent.type(field, "client");
    act(() => field.blur());
    expect(names()).toContain("client");
  });

  it("a duplicate name keeps the field open with the panel's message", async () => {
    fireEvent.doubleClick(screen.getByText("customer"));
    const field = screen.getByRole("textbox", { name: "Table name" });
    await userEvent.clear(field);
    await userEvent.type(field, "order{Enter}");
    expect(field).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(/already|in use/i);
    expect(names()).toEqual(["customer", "order"]);
  });

  it("pointer events in the field don't reach the canvas (no drag)", async () => {
    fireEvent.doubleClick(screen.getByText("customer"));
    const field = screen.getByRole("textbox", { name: "Table name" });
    expect(field.closest(".nodrag.nopan")).not.toBeNull();
    fireEvent.pointerDown(field);
    expect(store.getState().past).toHaveLength(0);
  });
});
