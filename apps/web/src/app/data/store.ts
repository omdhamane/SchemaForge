/**
 * Data grid state (feature 010; contracts/data-grid.md): which table's rows are open, the active
 * cell, an edit in progress, and the last message (paste, refusal). The rows themselves live only
 * in the model and change only through data commands.
 */
import { createStore, type StoreApi } from "zustand/vanilla";

export interface Cell {
  /** Index into the table's rows (0-based). */
  row: number;
  /** Index into the table's columns (0-based). */
  column: number;
}

export interface DataGridState {
  /** The open table, or null when the grid is closed. */
  tableId: string | null;
  active: Cell;
  /** The text being edited in the active cell, or null when not editing. */
  draft: string | null;
  /** Polite message (paste result, refusals). */
  message: string;
  messageId: number;
  /** Incremented to ask the grid to move focus to the active cell. */
  focusRequest: number;
  /** Where focus returns when the grid closes. */
  returnFocus: HTMLElement | null;
  open(tableId: string, at?: { rowId?: string; columnId?: string | null }): void;
  close(): void;
  setActive(cell: Cell, focus?: boolean): void;
  setDraft(draft: string | null): void;
  say(message: string): void;
  /** Resolves a row/column ID target to a cell once the grid knows the table (open → render). */
  pendingTarget: { rowId?: string; columnId?: string | null } | null;
  clearPending(): void;
  /** Feature 011: the table the CSV import dialog is for, or null when closed. */
  csvTableId: string | null;
  /** Feature 011: the sample-rows dialog, with the table to preselect. */
  generateFor: { tableId: string | null } | null;
  openCsv(tableId: string): void;
  openGenerate(tableId: string | null): void;
  closeEntryDialogs(): void;
  /** Feature 017: selected rows by ID (never saved), and the anchor of a Shift+click range. */
  selected: ReadonlySet<string>;
  anchor: string | null;
  /** Toggles one row; it becomes the range anchor. */
  toggleRow(rowId: string): void;
  /** Selects the rows between the anchor and `rowId` (in `order`), adding to the selection. */
  selectRange(rowId: string, order: readonly string[]): void;
  selectAll(order: readonly string[]): void;
  clearSelection(): void;
  /** Drops selected IDs that are no longer rows (after a delete or undo). */
  pruneSelection(existing: readonly string[]): void;
}

export type DataGridStore = StoreApi<DataGridState>;

const activeElement = (): HTMLElement | null => {
  const el = globalThis.document?.activeElement;
  return el instanceof HTMLElement && el !== document.body ? el : null;
};

export function createDataGridStore(): DataGridStore {
  return createStore<DataGridState>()((set, get) => ({
    tableId: null,
    active: { row: 0, column: 0 },
    draft: null,
    message: "",
    messageId: 0,
    focusRequest: 0,
    returnFocus: null,
    pendingTarget: null,
    open: (tableId, at) =>
      set({
        tableId,
        selected: get().tableId === tableId ? get().selected : new Set(),
        anchor: get().tableId === tableId ? get().anchor : null,
        active: { row: 0, column: 0 },
        draft: null,
        pendingTarget: at ?? null,
        returnFocus: get().tableId ? get().returnFocus : activeElement(),
        focusRequest: get().focusRequest + 1,
      }),
    close: () =>
      set({ tableId: null, draft: null, pendingTarget: null, selected: new Set(), anchor: null }),
    setActive: (active, focus = true) =>
      set({ active, draft: null, focusRequest: get().focusRequest + (focus ? 1 : 0) }),
    setDraft: (draft) => set({ draft }),
    say: (message) => set({ message, messageId: get().messageId + 1 }),
    clearPending: () => set({ pendingTarget: null }),
    csvTableId: null,
    generateFor: null,
    openCsv: (csvTableId) => set({ csvTableId, generateFor: null }),
    openGenerate: (tableId) => set({ generateFor: { tableId }, csvTableId: null }),
    closeEntryDialogs: () => set({ csvTableId: null, generateFor: null }),
    selected: new Set(),
    anchor: null,
    toggleRow: (rowId) => {
      const selected = new Set(get().selected);
      if (!selected.delete(rowId)) selected.add(rowId);
      set({ selected, anchor: rowId });
    },
    selectRange: (rowId, order) => {
      const anchor = get().anchor;
      const from = anchor === null ? -1 : order.indexOf(anchor);
      const to = order.indexOf(rowId);
      if (to < 0) return;
      if (from < 0) return get().toggleRow(rowId);
      const selected = new Set(get().selected);
      for (const id of order.slice(Math.min(from, to), Math.max(from, to) + 1)) selected.add(id);
      set({ selected });
    },
    selectAll: (order) => set({ selected: new Set(order) }),
    clearSelection: () => set({ selected: new Set(), anchor: null }),
    pruneSelection: (existing) => {
      const { selected, anchor } = get();
      const keep = new Set(existing);
      if ([...selected].every((id) => keep.has(id)) && (anchor === null || keep.has(anchor)))
        return;
      set({
        selected: new Set([...selected].filter((id) => keep.has(id))),
        anchor: anchor !== null && keep.has(anchor) ? anchor : null,
      });
    },
  }));
}

/** The app's data grid (one per editor). */
export const dataGridStore: DataGridStore = createDataGridStore();
