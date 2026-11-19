/**
 * T031 (feature 006; FR-019): the column type picker is a WAI-ARIA 1.2 combobox with search.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { createEditorStore, EditorStoreProvider, type EditorStore } from "@/app/store";
import { PropertiesPanel } from "@/components/properties/PropertiesPanel";
import { startModel } from "../../support/historySteps";

let store: EditorStore;

beforeEach(() => {
  store = createEditorStore({ model: startModel() });
  const order = store.getState().model.schema.tables.find((t) => t.name === "order")!;
  store.getState().select({ kind: "table", id: order.id });
  render(
    <EditorStoreProvider store={store}>
      <PropertiesPanel />
    </EditorStoreProvider>,
  );
});

const combobox = () =>
  within(screen.getByRole("group", { name: "Column customer_id" })).getByRole("combobox", {
    name: "Type",
  });
const type = () =>
  store.getState().model.schema.tables.find((t) => t.name === "order")!.columns[1]!.dataType;

describe("TypeCombobox", () => {
  it("follows the combobox pattern", async () => {
    const input = combobox();
    expect(input).toHaveValue("integer");
    expect(input).toHaveAttribute("aria-expanded", "false");
    const list = document.getElementById(input.getAttribute("aria-controls")!)!;
    expect(list).toHaveAttribute("role", "listbox");
    await userEvent.click(input);
    expect(input).toHaveAttribute("aria-expanded", "true");
    const active = document.getElementById(input.getAttribute("aria-activedescendant")!)!;
    expect(active).toHaveAttribute("role", "option");
    expect(active).toHaveTextContent("integer");
  });

  it("filters by substring, case-insensitively", async () => {
    await userEvent.click(combobox());
    await userEvent.keyboard("CHAR");
    const list = document.getElementById(combobox().getAttribute("aria-controls")!)!;
    const options = within(list)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(expect.arrayContaining(["char", "varchar"]));
    expect(options.every((o) => o!.includes("char"))).toBe(true);
  });

  it("Down and Up move, Enter chooses, as one history entry", async () => {
    await userEvent.click(combobox());
    // "int" matches smallint, integer, bigint, interval; the first is active.
    await userEvent.keyboard("int");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}{ArrowDown}{Enter}");
    expect(type()).toBe("bigint");
    expect(store.getState().past).toHaveLength(1);
    expect(combobox()).toHaveAttribute("aria-expanded", "false");
  });

  it("Enter picks the exact match", async () => {
    await userEvent.click(combobox());
    await userEvent.keyboard("text{Enter}");
    expect(type()).toBe("text");
  });

  it("Escape keeps the old value", async () => {
    await userEvent.click(combobox());
    await userEvent.keyboard("text{Escape}");
    expect(type()).toBe("integer");
    expect(combobox()).toHaveValue("integer");
    expect(store.getState().past).toHaveLength(0);
  });

  it("Tab chooses nothing", async () => {
    await userEvent.click(combobox());
    await userEvent.keyboard("text{Tab}");
    expect(type()).toBe("integer");
  });
});
