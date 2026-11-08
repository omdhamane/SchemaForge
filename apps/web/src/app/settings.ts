/**
 * Session settings (T030). Not persisted: MVP 1 has no browser storage.
 *
 * `singleKeyShortcuts` lets users turn off character-key shortcuts such as `T` or `?`
 * (WCAG 2.1.4 Character Key Shortcuts, FR-093). Modifier shortcuts and the palette stay on.
 */
import { createStore, type StoreApi } from "zustand/vanilla";

export interface SettingsState {
  singleKeyShortcuts: boolean;
  setSingleKeyShortcuts(enabled: boolean): void;
}

export type SettingsStore = StoreApi<SettingsState>;

export function createSettingsStore(): SettingsStore {
  return createStore<SettingsState>()((set) => ({
    singleKeyShortcuts: true,
    setSingleKeyShortcuts: (singleKeyShortcuts) => set({ singleKeyShortcuts }),
  }));
}

/** The application's settings for this browser session. */
export const settingsStore: SettingsStore = createSettingsStore();
