/**
 * T046 (feature 006; FR-027, FR-028): the properties panel starts with a summary card, and its
 * sections are disclosures whose state is kept per user.
 */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { readPreferences } from "@/app/dashboard/preferences";
import { sectionsStore } from "@/app/propertiesSections";
import { createEditorStore, EditorStoreProvider, type EditorStore } from "@/app/store";
import { PropertiesPanel } from "@/components/properties/PropertiesPanel";
import { startModel } from "../../support/historySteps";

let store: EditorStore;

beforeEach(() => {
  localStorage.clear();
  sectionsStore.getState().load(null);
  store = createEditorStore({ model: startModel() });
  render(
    <EditorStoreProvider store={store}>
      <PropertiesPanel />
    </EditorStoreProvider>,
  );
});

const select = (name: string) =>
  act(() =>
    store.getState().select({
      kind: "table",
      id: store.getState().model.schema.tables.find((t) => t.name === name)!.id,
    }),
  );
const term = (region: HTMLElement, label: string) =>
  within(region).getByText(label).nextElementSibling?.textContent;

describe("summary card", () => {
  it("with nothing selected: tables, relationships and status", () => {
    const summary = screen.getByRole("region", { name: "Schema summary" });
    expect(term(summary, "Tables")).toBe("2");
    expect(term(summary, "Relationships")).toBe("0");
    expect(term(summary, "Schema status")).toMatch(/Valid|error|warning/);
  });

  it("for a table: name, columns, primary key, relationships and status", () => {
    select("order");
    const summary = screen.getByRole("region", { name: "Table summary" });
    expect(term(summary, "Selected table")).toBe("order");
    expect(term(summary, "Columns")).toBe("2");
    expect(term(summary, "Primary key")).toBe("id");
    expect(term(summary, "Relationships")).toBe("0");
  });
});

describe("sections", () => {
  it("are disclosure buttons with aria-expanded", async () => {
    select("order");
    const columns = screen.getByRole("button", { name: /^Columns/ });
    expect(columns).toHaveAttribute("aria-expanded", "true");
    const content = document.getElementById(columns.getAttribute("aria-controls")!)!;
    expect(content).toBeVisible();
    await userEvent.click(columns);
    expect(columns).toHaveAttribute("aria-expanded", "false");
    expect(content).not.toBeVisible();
    for (const name of [/^Keys/, /^Indexes/, /^Relationships/]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-expanded", "true");
    }
  });

  it("keep their state per user", async () => {
    select("order");
    await userEvent.click(screen.getByRole("button", { name: /^Indexes/ }));
    expect(readPreferences(null).propertiesSections.indexes).toBe("closed");
    act(() => sectionsStore.getState().load("someone-else"));
    expect(screen.getByRole("button", { name: /^Indexes/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    act(() => sectionsStore.getState().load(null));
    expect(screen.getByRole("button", { name: /^Indexes/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
});
