/**
 * Open or closed sections of the properties panel (feature 006, T050; FR-028, data-model §3).
 * Kept per user in the preferences; all open by default. A command that focuses a field inside a
 * closed section opens it first (`openSectionOf`), so no keyboard path is lost.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import { readPreferences, updatePreferences, type SectionId } from "./dashboard/preferences";

export interface SectionsState {
  userId: string | null;
  closed: Partial<Record<SectionId, true>>;
  /** Loads the user's saved state (on sign-in or user change). */
  load(userId: string | null): void;
  setOpen(id: SectionId, open: boolean): void;
}

export type SectionsStore = StoreApi<SectionsState>;

export function createSectionsStore(): SectionsStore {
  return createStore<SectionsState>()((set, get) => ({
    userId: null,
    closed: {},
    load(userId) {
      const saved = readPreferences(userId).propertiesSections;
      const closed: SectionsState["closed"] = {};
      for (const [id, state] of Object.entries(saved)) {
        if (state === "closed") closed[id as SectionId] = true;
      }
      set({ userId, closed });
    },
    setOpen(id, open) {
      const closed = { ...get().closed };
      if (open) delete closed[id];
      else closed[id] = true;
      set({ closed });
      const propertiesSections = Object.fromEntries(
        (["columns", "keys", "indexes", "relationships"] as const).map((s) => [
          s,
          closed[s] ? "closed" : "open",
        ]),
      );
      updatePreferences(get().userId, { propertiesSections });
    },
  }));
}

export const sectionsStore: SectionsStore = createSectionsStore();

/** Opens the closed section that contains `element`, if any; true if one was opened. */
export function openSectionOf(
  element: Element | null,
  store: SectionsStore = sectionsStore,
): boolean {
  const section = element?.closest<HTMLElement>("[data-section-id]");
  const id = section?.dataset.sectionId as SectionId | undefined;
  if (!id || !store.getState().closed[id]) return false;
  store.getState().setOpen(id, true);
  return true;
}
