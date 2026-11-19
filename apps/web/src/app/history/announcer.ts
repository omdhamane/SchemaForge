/**
 * The polite announcement after an undo or redo (feature 006; FR-013, ui-commands.md): "Undid:
 * rename table customer". `id` changes with every announcement, so the live region speaks again
 * when the same phrase repeats.
 */
import { createStore, type StoreApi } from "zustand/vanilla";

export interface HistoryAnnouncerState {
  message: string;
  id: number;
  announce(message: string): void;
}

export type HistoryAnnouncer = StoreApi<HistoryAnnouncerState>;

export function createHistoryAnnouncer(): HistoryAnnouncer {
  return createStore<HistoryAnnouncerState>()((set, get) => ({
    message: "",
    id: 0,
    announce: (message) => set({ message, id: get().id + 1 }),
  }));
}

export const historyAnnouncer: HistoryAnnouncer = createHistoryAnnouncer();
