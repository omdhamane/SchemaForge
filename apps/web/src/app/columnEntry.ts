/**
 * "Enter adds the next column" (feature 006, T034; FR-018, research R5). After a column name is
 * committed with Enter (canvas or panel), a new column is added right after it, in the same history
 * entry as the rename. The new column is "pending" until the user changes it: Escape, or leaving
 * it untouched, removes it again without leaving a history entry.
 */
import { addColumn, deleteColumn } from "@/domain/commands/columnCommands";
import { findColumn } from "@/domain/model";
import type { EditorStore } from "./store";

export interface PendingColumn {
  columnId: string;
  /** The revision right after the column was added: still untouched while it is current. */
  revision: number;
}

let pending: PendingColumn | null = null;

export const pendingColumn = (): PendingColumn | null => pending;

/**
 * Adds a column after `columnId`. `revisionBefore` is the revision before the name was committed:
 * if the commit changed the model, the new column joins that history entry.
 */
export function addColumnAfter(
  editor: EditorStore,
  columnId: string,
  revisionBefore: number,
): string | null {
  const state = editor.getState();
  const location = findColumn(state.model, columnId);
  if (!location) return null;
  const add = () => state.dispatch(addColumn(location.table.id, { after: columnId }));
  const tableName = location.table.name || "(unnamed)";
  const result =
    state.revision !== revisionBefore
      ? state.amendLast(`rename column ${tableName}.${location.column.name} and add the next`, add)
      : add();
  if (!result.ok) return null;
  const table = result.model.schema.tables.find((t) => t.id === location.table.id);
  const index = table?.columns.findIndex((c) => c.id === columnId) ?? -1;
  const added = table?.columns[index + 1];
  if (!added) return null;
  pending = { columnId: added.id, revision: editor.getState().revision };
  return added.id;
}

/**
 * Removes the pending column if it is `columnId` and nothing has changed since it was added.
 * Returns the column before it (to take focus), or null if nothing was removed.
 */
export function discardPendingColumn(editor: EditorStore, columnId: string): string | null {
  const state = editor.getState();
  if (!pending || pending.columnId !== columnId) return null;
  const untouched = pending.revision === state.revision;
  pending = null;
  if (!untouched) return null;
  const location = findColumn(state.model, columnId);
  if (!location) return null;
  const index = location.table.columns.findIndex((c) => c.id === columnId);
  const before = location.table.columns[index - 1];
  // What is left of the entry is the rename (if there was one; otherwise the entry goes away).
  const label = `rename column ${location.table.name || "(unnamed)"}.${before?.name ?? ""}`;
  state.amendLast(label, () => state.dispatch(deleteColumn(columnId)));
  return before?.id ?? null;
}

/** Whether a pointer button is down (a blur from a click: wait until the click has happened). */
let pointerDown = false;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => (pointerDown = true), true);
  window.addEventListener("pointerup", () => (pointerDown = false), true);
  window.addEventListener("pointercancel", () => (pointerDown = false), true);
}

/**
 * Like `discardPendingColumn`, but when the field lost focus to a pointer press, waits until the
 * click has been handled: removing the column at once would move what is being clicked (for
 * example "Add column" right below it).
 */
export function discardPendingColumnSoon(editor: EditorStore, columnId: string): void {
  if (!pointerDown) {
    discardPendingColumn(editor, columnId);
    return;
  }
  window.addEventListener(
    "pointerup",
    () => setTimeout(() => discardPendingColumn(editor, columnId), 0),
    { once: true, capture: true },
  );
}

/** Forgets the pending column (e.g. when another column is edited). */
export function clearPendingColumn(): void {
  pending = null;
}
