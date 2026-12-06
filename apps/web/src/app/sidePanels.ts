/**
 * Collapsed editor side panels (Modeling Tools on the left, Properties on the right). Kept per
 * user in the preferences, so a panel stays collapsed after a reload; both expanded by default.
 * Every tool stays reachable while its panel is collapsed: through its shortcut or the command
 * palette.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import { readPreferences, updatePreferences, type SidePanelId } from "./dashboard/preferences";

export interface SidePanelsState {
  userId: string | null;
  collapsed: ReadonlySet<SidePanelId>;
  /** Loads the user's saved state (on sign-in or user change). */
  load(userId: string | null): void;
  setCollapsed(id: SidePanelId, collapsed: boolean): void;
  toggle(id: SidePanelId): void;
}

export type SidePanelsStore = StoreApi<SidePanelsState>;

export function createSidePanelsStore(): SidePanelsStore {
  return createStore<SidePanelsState>()((set, get) => ({
    userId: null,
    collapsed: new Set(),
    load(userId) {
      set({ userId, collapsed: new Set(readPreferences(userId).collapsedPanels) });
    },
    setCollapsed(id, collapsed) {
      const next = new Set(get().collapsed);
      if (collapsed) next.add(id);
      else next.delete(id);
      set({ collapsed: next });
      updatePreferences(get().userId, { collapsedPanels: [...next].sort() });
    },
    toggle(id) {
      get().setCollapsed(id, !get().collapsed.has(id));
    },
  }));
}

export const sidePanelsStore: SidePanelsStore = createSidePanelsStore();

const PANEL_OF_REGION: Record<string, SidePanelId> = {
  "modeling-tools": "modelingTools",
  properties: "properties",
};

/**
 * Expands the collapsed side panel that contains `element`, if any (a command focusing a field in
 * Properties, for example); true if one was expanded.
 */
export function expandPanelOf(
  element: Element | null,
  store: SidePanelsStore = sidePanelsStore,
): boolean {
  const region = element?.closest<HTMLElement>("[data-region]")?.dataset.region;
  const id = region ? PANEL_OF_REGION[region] : undefined;
  if (!id || !store.getState().collapsed.has(id)) return false;
  store.getState().setCollapsed(id, false);
  return true;
}
