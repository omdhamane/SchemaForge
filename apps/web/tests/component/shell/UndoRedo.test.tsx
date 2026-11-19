/**
 * T014 (feature 006; FR-011, FR-013, FR-014): the Undo and Redo buttons, their shortcuts, and the
 * polite announcement.
 */
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commandRegistry } from "@/app/commands";
import { historyAnnouncer } from "@/app/history/announcer";
import { registerHistoryCommands } from "@/app/registerHistoryCommands";
import { createSettingsStore } from "@/app/settings";
import { createShortcutDispatcher } from "@/app/shortcuts";
import { createEditorStore, EditorStoreProvider, type EditorStore } from "@/app/store";
import { HistoryAnnouncement, UndoRedoButtons } from "@/components/history/UndoRedo";
import { createTable } from "@/domain/commands/tableCommands";

let store: EditorStore;
let cleanup: () => void;

beforeEach(() => {
  store = createEditorStore();
  const off = registerHistoryCommands(commandRegistry, store);
  const dispatcher = createShortcutDispatcher({
    registry: commandRegistry,
    settings: createSettingsStore(),
  });
  const listener = (event: KeyboardEvent) => void dispatcher.handleKeyDown(event);
  document.addEventListener("keydown", listener);
  cleanup = () => {
    off();
    document.removeEventListener("keydown", listener);
  };
  historyAnnouncer.setState({ message: "", id: 0 });
  render(
    <EditorStoreProvider store={store}>
      <UndoRedoButtons className="" />
      <input aria-label="Name" />
      <HistoryAnnouncement />
    </EditorStoreProvider>,
  );
});

afterEach(() => cleanup());

const undo = () => screen.getByRole("button", { name: "Undo" });
const redo = () => screen.getByRole("button", { name: "Redo" });
const tables = () => store.getState().model.schema.tables.length;

describe("Undo and Redo", () => {
  it("are disabled when there is nothing to undo or redo, with tooltips and shortcuts", () => {
    expect(undo()).toBeDisabled();
    expect(redo()).toBeDisabled();
    expect(undo()).toHaveAttribute("title", "Undo (Ctrl+Z)");
    expect(undo()).toHaveAttribute("aria-keyshortcuts", "Control+Z");
    expect(redo()).toHaveAttribute("title", "Redo (Ctrl+Shift+Z)");
    expect(redo()).toHaveAttribute("aria-keyshortcuts", "Control+Shift+Z Control+Y");
  });

  it("undo and redo from the buttons, and announce it politely", async () => {
    act(() => void store.getState().dispatch(createTable({ name: "customer" })));
    expect(undo()).toBeEnabled();
    await userEvent.click(undo());
    expect(tables()).toBe(0);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent("Undid: add table customer");
    expect(redo()).toBeEnabled();
    await userEvent.click(redo());
    expect(tables()).toBe(1);
    expect(status).toHaveTextContent("Redid: add table customer");
  });

  it("work with Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y outside text fields", async () => {
    act(() => void store.getState().dispatch(createTable({ name: "customer" })));
    undo().focus();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(tables()).toBe(0);
    await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(tables()).toBe(1);
    await userEvent.keyboard("{Control>}z{/Control}");
    await userEvent.keyboard("{Control>}y{/Control}");
    expect(tables()).toBe(1);
  });

  it("leave Ctrl+Z to a text field that has focus", async () => {
    act(() => void store.getState().dispatch(createTable({ name: "customer" })));
    screen.getByRole("textbox", { name: "Name" }).focus();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(tables()).toBe(1);
  });

  it("say there is nothing to undo when the shortcut has nothing to do", async () => {
    document.body.focus();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(screen.getByRole("status")).toHaveTextContent("Nothing to undo");
  });

  it("are disabled while the project is read-only", () => {
    act(() => {
      store.getState().dispatch(createTable({ name: "customer" }));
      store.getState().setReadOnly("This project is archived.");
    });
    expect(undo()).toBeDisabled();
  });
});
