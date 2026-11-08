/** T078 — validation status badge and issues list (FR-070, FR-071, FR-091). */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorStoreProvider, createEditorStore } from "@/app/store";
import { createUiStore, UiStoreProvider } from "@/app/ui";
import { IssuesPanel } from "@/components/validation/IssuesPanel";
import { ValidationStatus } from "@/components/validation/ValidationStatus";
import { addColumn, renameColumn } from "@/domain/commands/columnCommands";
import { createTable } from "@/domain/commands/tableCommands";
import { createDefaultValidationEngine } from "@/domain/validation/rules";
import { testContext } from "../support/domain";

afterEach(() => vi.useRealTimers());

/** A table without a primary key (warning) whose column has an empty name (error). */
function setup(onActivate = vi.fn()) {
  const editor = createEditorStore({
    ids: testContext().ids,
    engine: createDefaultValidationEngine(),
  });
  const ui = createUiStore();
  act(() => {
    editor.getState().dispatch(createTable({ name: "orders" }));
    const tableId = editor.getState().model.schema.tables[0]!.id;
    editor.getState().dispatch(addColumn(tableId, { name: "id", dataType: "bigint" }));
    const columnId = editor.getState().model.schema.tables[0]!.columns[0]!.id;
    editor.getState().dispatch(renameColumn(columnId, ""));
  });
  ui.getState().setIssuesOpen(true);
  render(
    <EditorStoreProvider store={editor}>
      <UiStoreProvider store={ui}>
        <ValidationStatus />
        <IssuesPanel onActivate={onActivate} />
      </UiStoreProvider>
    </EditorStoreProvider>,
  );
  return { editor, ui, onActivate };
}

describe("ValidationStatus", () => {
  it('reads "N errors, M warnings" and opens the issues list', () => {
    const { ui } = setup();
    act(() => ui.getState().setIssuesOpen(false));
    const badge = screen.getByRole("button", { name: /1 error, 1 warning/ });
    expect(badge).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(badge);
    expect(ui.getState().issuesOpen).toBe(true);
    expect(badge).toHaveAttribute("aria-expanded", "true");
  });

  it('reads "Valid" when there are no issues', () => {
    const editor = createEditorStore({
      ids: testContext().ids,
      engine: createDefaultValidationEngine(),
    });
    render(
      <EditorStoreProvider store={editor}>
        <UiStoreProvider store={createUiStore()}>
          <ValidationStatus />
        </UiStoreProvider>
      </EditorStoreProvider>,
    );
    expect(screen.getByRole("button", { name: /^Validation: Valid/ })).toBeInTheDocument();
  });

  it("announces counts only, after a debounce, in a polite live region", () => {
    vi.useFakeTimers();
    const { editor } = setup();
    const live = screen.getByRole("status");
    expect(live).toHaveAttribute("aria-live", "polite");
    act(() => vi.advanceTimersByTime(600));
    expect(live).toHaveTextContent("1 error, 1 warning");
    act(() => {
      const columnId = editor.getState().model.schema.tables[0]!.columns[0]!.id;
      editor.getState().dispatch(renameColumn(columnId, "id"));
    });
    expect(live).toHaveTextContent("1 error, 1 warning"); // not yet: debounced
    act(() => vi.advanceTimersByTime(600));
    expect(live).toHaveTextContent("0 errors, 1 warning");
    expect(live.textContent).not.toMatch(/primary key|empty/i); // counts only, no messages
  });
});

describe("IssuesPanel", () => {
  it("lists issues in engine order with a text severity label, the message, and the target", () => {
    setup();
    const list = screen.getByRole("list", { name: "Validation issues" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(/Error/);
    expect(items[0]).toHaveTextContent(/Column name is empty/);
    expect(items[0]).toHaveTextContent("orders.(unnamed)");
    expect(items[1]).toHaveTextContent(/Warning/);
    expect(items[1]).toHaveTextContent(/no primary key/);
    expect(items[1]).toHaveTextContent("orders");
  });

  it("activates an issue on click and on Enter", () => {
    const { onActivate, editor } = setup();
    const [first, second] = within(
      screen.getByRole("list", { name: "Validation issues" }),
    ).getAllByRole("button");
    fireEvent.click(first!);
    expect(onActivate).toHaveBeenCalledWith(editor.getState().issues[0]);
    fireEvent.keyDown(second!, { key: "Enter" });
    expect(onActivate).toHaveBeenLastCalledWith(editor.getState().issues[1]);
  });

  it("says when there are no issues, and is hidden while closed", () => {
    const { editor, ui } = setup();
    act(() => {
      const columnId = editor.getState().model.schema.tables[0]!.columns[0]!.id;
      editor.getState().dispatch(renameColumn(columnId, "id"));
      editor.getState().dispatch(createTable({ name: "x" }));
    });
    expect(screen.getByRole("region", { name: "Issues" })).toBeInTheDocument();
    act(() => ui.getState().setIssuesOpen(false));
    expect(screen.queryByRole("region", { name: "Issues" })).toBeNull();
  });
});
