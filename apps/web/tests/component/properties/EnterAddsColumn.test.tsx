/**
 * T030 (feature 006; FR-018): Enter in a column name commits it and adds a focused column after it,
 * in one history entry; Escape (or leaving) a new, untouched column removes it with no entry.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEditorStore, EditorStoreProvider, type EditorStore } from "@/app/store";
import { uiStore } from "@/app/ui";
import { SchemaCanvas } from "@/components/canvas/SchemaCanvas";
import { PropertiesPanel } from "@/components/properties/PropertiesPanel";
import { startModel } from "../../support/historySteps";

let store: EditorStore;

const orderColumns = () =>
  store
    .getState()
    .model.schema.tables.find((t) => t.name === "order")!
    .columns.map((c) => c.name);

beforeEach(() => {
  store = createEditorStore({ model: startModel() });
  uiStore.setState({ inlineEdit: null });
  const order = store.getState().model.schema.tables.find((t) => t.name === "order")!;
  store.getState().select({ kind: "table", id: order.id });
  render(
    <EditorStoreProvider store={store}>
      <main data-region="canvas">
        <SchemaCanvas />
      </main>
      <PropertiesPanel />
    </EditorStoreProvider>,
  );
});

// Let pending focus moves (two animation frames) run before the test environment goes away.
afterEach(
  () =>
    new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    ),
);

const panel = () => screen.getByRole("complementary", { name: "Properties" });
const nameField = (column: string) =>
  within(within(panel()).getByRole("group", { name: `Column ${column}` })).getByRole("textbox", {
    name: "Name",
  });

describe("Enter adds the next column (panel)", () => {
  it("commits the name and adds a focused column after it, in one entry", async () => {
    const field = nameField("id");
    await userEvent.clear(field);
    await userEvent.type(field, "order_id{Enter}");
    expect(orderColumns()).toEqual(["order_id", "column_1", "customer_id"]);
    expect(store.getState().past).toHaveLength(1);
    await waitFor(() => expect(nameField("column_1")).toHaveFocus());
    act(() => void store.getState().undo());
    expect(orderColumns()).toEqual(["id", "customer_id"]);
  });

  it("Escape on the new, untouched column removes it without an entry", async () => {
    await userEvent.click(nameField("customer_id"));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(nameField("column_1")).toHaveFocus());
    expect(orderColumns()).toEqual(["id", "customer_id", "column_1"]);
    await userEvent.keyboard("{Escape}");
    expect(orderColumns()).toEqual(["id", "customer_id"]);
    expect(store.getState().past).toHaveLength(0);
  });

  it("a renamed column then Escape on the new one keeps just the rename", async () => {
    const field = nameField("customer_id");
    await userEvent.clear(field);
    await userEvent.type(field, "buyer_id{Enter}");
    await waitFor(() => expect(nameField("column_1")).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    expect(orderColumns()).toEqual(["id", "buyer_id"]);
    expect(store.getState().past).toHaveLength(1);
    expect(store.getState().past[0]!.label).toBe("rename column order.buyer_id");
  });
});

describe("Enter adds the next column (canvas)", () => {
  it("Enter in a column name on the canvas adds the next one and edits it", async () => {
    const row = [...document.querySelectorAll<HTMLElement>("[data-canvas-column-id]")].find((r) =>
      r.textContent?.startsWith("id"),
    )!;
    fireEvent.doubleClick(within(row).getByText("id", { exact: true }));
    const field = screen.getByRole("textbox", { name: /^Column name of / });
    await userEvent.keyboard("{Enter}");
    expect(field).not.toBeInTheDocument();
    const next = await screen.findByRole("textbox", { name: /^Column name of / });
    expect(next).toHaveValue("column_1");
    await userEvent.keyboard("{Escape}");
    expect(store.getState().past).toHaveLength(0);
  });
});
