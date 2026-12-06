/**
 * Collapsed or expanded side panels (feature 009, FR-010, research R4): Modeling Tools (left) and
 * Properties (right). Kept per user in the preferences. A collapsed panel keeps its content mounted
 * but hidden; a command that focuses something inside it expands it first (`openPanelOf`, used by
 * `focusLater`), so no keyboard path is lost.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import { readPreferences, updatePreferences, type PanelId } from "./dashboard/preferences";

export type { PanelId };

export interface PanelsState {
  userId: string | null;
  collapsed: Partial<Record<PanelId, true>>;
  /** Loads the user's saved state (on sign-in or user change). */
  load(userId: string | null): void;
  setCollapsed(id: PanelId, collapsed: boolean): void;
}

export type PanelsStore = StoreApi<PanelsState>;

export function createPanelsStore(): PanelsStore {
  return createStore<PanelsState>()((set, get) => ({
    userId: null,
    collapsed: {},
    load(userId) {
      const saved = readPreferences(userId).panels;
      const collapsed: PanelsState["collapsed"] = {};
      for (const [id, state] of Object.entries(saved)) {
        if (state === "collapsed") collapsed[id as PanelId] = true;
      }
      set({ userId, collapsed });
    },
    setCollapsed(id, isCollapsed) {
      const collapsed = { ...get().collapsed };
      if (isCollapsed) collapsed[id] = true;
      else delete collapsed[id];
      set({ collapsed });
      updatePreferences(get().userId, {
        panels: {
          modelingTools: collapsed.modelingTools ? "collapsed" : "expanded",
          properties: collapsed.properties ? "collapsed" : "expanded",
        },
      });
    },
  }));
}

export const panelsStore: PanelsStore = createPanelsStore();

/** Expands the collapsed side panel that contains `element`, if any; true if one was expanded. */
export function openPanelOf(element: Element | null, store: PanelsStore = panelsStore): boolean {
  const panel = element?.closest<HTMLElement>("[data-panel-id]");
  const id = panel?.dataset.panelId as PanelId | undefined;
  if (!id || !store.getState().collapsed[id]) return false;
  store.getState().setCollapsed(id, false);
  return true;
}
