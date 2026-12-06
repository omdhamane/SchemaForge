/** Canvas tooltips on tables, columns and relationships (feature 009, FR-006 – FR-008). */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOVER_DELAY_MS, canvasTooltipStore } from "@/app/canvasTooltip";
import { createEditorStore, EditorStoreProvider, type EditorStore } from "@/app/store";
import { SchemaCanvas } from "@/components/canvas/SchemaCanvas";
import { tableNamed } from "../../support/domain";
import { startModel } from "../../support/historySteps";

let store: EditorStore;

const tableNode = (name: string) =>
  screen.getByRole("group", { name: new RegExp(`^Table ${name},`) });

beforeEach(() => {
  canvasTooltipStore.getState().close();
  canvasTooltipStore.getState().setSuppressed(false);
  store = createEditorStore({ model: startModel() });
  render(
    <EditorStoreProvider store={store}>
      <main data-region="canvas">
        <SchemaCanvas />
      </main>
    </EditorStoreProvider>,
  );
});

afterEach(() => {
  vi.useRealTimers();
  canvasTooltipStore.getState().close();
});

describe("canvas tooltip", () => {
  it("opens on keyboard focus of a table and is linked with aria-describedby", () => {
    const node = tableNode("order");
    act(() => node.focus());
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("order");
    expect(tooltip).toHaveTextContent("2 columns");
    expect(tooltip).toHaveTextContent("Primary key: id");
    expect(node).toHaveAttribute("aria-describedby", "canvas-tooltip");
  });

  it("closes on Esc and keeps the selection and focus", () => {
    const order = tableNamed(store.getState().model, "order");
    act(() => store.getState().select({ kind: "table", id: order.id }));
    const node = tableNode("order");
    act(() => node.focus());
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.keyDown(node, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(store.getState().selection).toEqual({ kind: "table", id: order.id });
    expect(document.activeElement).toBe(node);
  });

  it("closes on blur", () => {
    const node = tableNode("order");
    act(() => node.focus());
    act(() => node.blur());
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("opens on hover over a column after the delay", () => {
    vi.useFakeTimers();
    const row = [...document.querySelectorAll<HTMLElement>("[data-canvas-column-id]")].find((r) =>
      r.textContent?.includes("customer_id"),
    )!;
    fireEvent.pointerEnter(row);
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => vi.advanceTimersByTime(HOVER_DELAY_MS));
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveAttribute("data-tooltip-kind", "column");
    expect(tooltip).toHaveTextContent("order.customer_id");
  });
});
