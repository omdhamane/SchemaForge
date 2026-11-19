/**
 * T045 (feature 006; FR-021 – FR-024, Constitution VIII.4): the relationship dialog opened from a
 * table menu, a column menu and a drag; its plain-language summary; and the result selected and
 * announced.
 */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { historyAnnouncer } from "@/app/history/announcer";
import { relationshipSummary } from "@/app/relationshipSummary";
import { createEditorStore, EditorStoreProvider, type EditorStore } from "@/app/store";
import { uiStore } from "@/app/ui";
import { CreateRelationshipDialog } from "@/components/dialogs/CreateRelationshipDialog";
import { updateColumn } from "@/domain/commands/columnCommands";
import { addUniqueConstraint } from "@/domain/commands/keyCommands";
import { startModel } from "../../support/historySteps";

let store: EditorStore;
const table = (name: string) => store.getState().model.schema.tables.find((t) => t.name === name)!;
const col = (t: string, c: string) => table(t).columns.find((x) => x.name === c)!.id;

beforeEach(() => {
  store = createEditorStore({ model: startModel() });
  uiStore.setState({ relationship: null });
  historyAnnouncer.setState({ message: "", id: 0 });
  render(
    <EditorStoreProvider store={store}>
      <CreateRelationshipDialog />
    </EditorStoreProvider>,
  );
});

const dialog = () => screen.getByRole("dialog", { name: "Create relationship" });
const open = (init: Parameters<ReturnType<typeof uiStore.getState>["openRelationship"]>[0]) =>
  act(() => uiStore.getState().openRelationship(init));

describe("prefilled", () => {
  it("from a table menu: the table is the child", () => {
    open({ childTableId: table("order").id });
    expect(within(dialog()).getByRole("combobox", { name: "Child table" })).toHaveValue(
      table("order").id,
    );
  });

  it("from a column menu: the column pairs with the parent key", async () => {
    store.getState().dispatch(updateColumn(col("order", "customer_id"), { nullable: false }));
    open({ childTableId: table("order").id, childColumnId: col("order", "customer_id") });
    await userEvent.selectOptions(
      within(dialog()).getByRole("combobox", { name: "Parent table" }),
      table("customer").id,
    );
    expect(within(dialog()).getByRole("combobox", { name: "Child column for id" })).toHaveValue(
      col("order", "customer_id"),
    );
    expect(within(dialog()).getByRole("button", { name: "Create relationship" })).toBeEnabled();
  });

  it("from a drag: both tables", () => {
    open({ childTableId: table("order").id, parentTableId: table("customer").id });
    expect(within(dialog()).getByRole("combobox", { name: "Parent table" })).toHaveValue(
      table("customer").id,
    );
  });
});

describe("summary sentence", () => {
  it("says one-to-many in plain words, in a polite region", async () => {
    store.getState().dispatch(updateColumn(col("order", "customer_id"), { nullable: false }));
    open({ childTableId: table("order").id, parentTableId: table("customer").id });
    await userEvent.selectOptions(
      within(dialog()).getByRole("combobox", { name: "Child column for id" }),
      col("order", "customer_id"),
    );
    const summary = screen.getByTestId("relationship-summary");
    expect(summary).toHaveAttribute("aria-live", "polite");
    expect(summary).toHaveTextContent(
      "Each order belongs to one customer; a customer can have many orders.",
    );
  });

  it("says zero or one when the child column is nullable", () => {
    const model = store.getState().model;
    expect(
      relationshipSummary(model, {
        childTableId: table("order").id,
        childColumnIds: [col("order", "customer_id")],
        parentTableId: table("customer").id,
      }),
    ).toBe("Each order belongs to zero or one customer; a customer can have many orders.");
  });

  it("says at most one only when a unique constraint enforces it", () => {
    store
      .getState()
      .dispatch(addUniqueConstraint(table("order").id, [col("order", "customer_id")]));
    const model = store.getState().model;
    expect(
      relationshipSummary(model, {
        childTableId: table("order").id,
        childColumnIds: [col("order", "customer_id")],
        parentTableId: table("customer").id,
      }),
    ).toBe("Each order belongs to zero or one customer; a customer can have at most one order.");
  });
});

describe("after creating", () => {
  it("selects the relationship and announces it", async () => {
    open({ childTableId: table("order").id, parentTableId: table("customer").id });
    await userEvent.selectOptions(
      within(dialog()).getByRole("combobox", { name: "Child column for id" }),
      col("order", "customer_id"),
    );
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create relationship" }));
    const fk = store.getState().model.schema.foreignKeys[0]!;
    expect(store.getState().selection).toEqual({ kind: "foreignKey", id: fk.id });
    expect(historyAnnouncer.getState().message).toBe("Relationship order → customer created");
  });
});
