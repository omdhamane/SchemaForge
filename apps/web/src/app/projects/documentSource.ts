/**
 * Where the model in the editor comes from (feature 004, research R12, data-model §4): a local file
 * (MVP 1) or a server project. Save, autosave, the header and the read-only rules follow it.
 */
import { createStore, type StoreApi } from "zustand/vanilla";

export type DocumentSource =
  | { kind: "local" }
  | { kind: "server"; projectId: string; name: string; baseRevision: number; archived: boolean };

export interface DocumentSourceState {
  source: DocumentSource;
  setLocal(): void;
  setServer(project: {
    projectId: string;
    name: string;
    baseRevision: number;
    archived: boolean;
  }): void;
  /** Updates a server source (new base revision, rename, archive); ignored for a local one. */
  update(change: Partial<{ name: string; baseRevision: number; archived: boolean }>): void;
}

export type DocumentSourceStore = StoreApi<DocumentSourceState>;

export function createDocumentSourceStore(): DocumentSourceStore {
  return createStore<DocumentSourceState>()((set, get) => ({
    source: { kind: "local" },
    setLocal: () => set({ source: { kind: "local" } }),
    setServer: (project) => set({ source: { kind: "server", ...project } }),
    update(change) {
      const { source } = get();
      if (source.kind === "server") set({ source: { ...source, ...change } });
    },
  }));
}

export const appDocumentSource: DocumentSourceStore = createDocumentSourceStore();

/** True when edits must not be made or saved (an archived server project). */
export const isReadOnly = (state: DocumentSourceState): boolean =>
  state.source.kind === "server" && state.source.archived;
