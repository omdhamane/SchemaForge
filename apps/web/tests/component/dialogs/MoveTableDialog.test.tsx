/**
 * T051 (feature 006; FR-041, WCAG 2.5.7): moving a table without dragging.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { createEditorStore, EditorStoreProvider, type EditorStore } from "@/app/store";
import { uiStore } from "@/app/ui";
import { MOVE_DIALOG_STEP, MoveTableDialog } from "@/components/dialogs/MoveTableDialog";
import { startModel } from "../../support/historySteps";

let store: EditorStore;
let tableId: string;
const position = () => store.getState().model.layout.tables[tableId]!;

beforeEach(() => {
  store = createEditorStore({ model: startModel() });
  tableId = store.getState().model.schema.tables.find((t) => t.name === "order")!.id;
  render(
    <EditorStoreProvider store={store}>
      <MoveTableDialog />
    </EditorStoreProvider>,
  );
  act(() => uiStore.getState().setMoveTable(tableId));
});

const dialog = () => screen.getByRole("dialog", { name: "Move order" });

describe("MoveTableDialog", () => {
  it("has four named arrow buttons", () => {
    for (const name of ["Move up", "Move left", "Move right", "Move down"]) {
      expect(within(dialog()).getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("moves one grid step per click, each one history entry", async () => {
    const start = position();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Move right" }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Move down" }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Move left" }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Move down" }));
    expect(position()).toEqual({ x: start.x, y: start.y + 2 * MOVE_DIALOG_STEP });
    expect(store.getState().past).toHaveLength(4);
    expect(store.getState().past[0]!.label).toBe("move table order");
  });

  it("sets a position with the X and Y fields", async () => {
    const x = within(dialog()).getByRole("spinbutton", { name: "X" });
    fireEvent.change(x, { target: { value: "480" } });
    fireEvent.keyDown(x, { key: "Enter" });
    const y = within(dialog()).getByRole("spinbutton", { name: "Y" });
    fireEvent.change(y, { target: { value: "240" } });
    fireEvent.keyDown(y, { key: "Enter" });
    expect(position()).toEqual({ x: 480, y: 240 });
    expect(store.getState().past).toHaveLength(2);
  });

  it("Done closes it", async () => {
    await userEvent.click(within(dialog()).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(uiStore.getState().moveTableId).toBeNull();
  });
});
