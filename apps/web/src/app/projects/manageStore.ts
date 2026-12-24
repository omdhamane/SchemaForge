/**
 * Manage schemas (feature 015, US2; FR-004 – FR-006): every schema of the signed-in user, active
 * and archived, with its counts and approximate storage, and the actions on it. Each change
 * reloads the overview, so the counts shown are the server's.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { Project, ProjectOverview, ProjectsApi } from "./projectsApi";

export type Outcome = { ok: true } | { ok: false; message: string };

export interface ManageState {
  status: "loading" | "ready" | "error";
  schemas: ProjectOverview[];
  load(): Promise<void>;
  rename(projectId: string, name: string): Promise<Outcome>;
  duplicate(projectId: string): Promise<Project | null>;
  setArchived(projectId: string, archived: boolean): Promise<boolean>;
  remove(projectId: string): Promise<Outcome>;
}

export type ManageStore = StoreApi<ManageState>;

/** Newest edit first. */
const newestFirst = (a: ProjectOverview, b: ProjectOverview) =>
  b.updatedAt.localeCompare(a.updatedAt);

export function createManageStore(api: ProjectsApi): ManageStore {
  let request = 0;
  return createStore<ManageState>()((set, get) => {
    const refresh = async () => {
      const mine = ++request;
      const result = await api.overview();
      if (mine !== request) return;
      set(
        result.kind === "ok"
          ? { status: "ready", schemas: [...result.projects].sort(newestFirst) }
          : { status: "error", schemas: [] },
      );
    };
    return {
      status: "loading",
      schemas: [],

      async load() {
        set({ status: "loading" });
        await refresh();
      },

      async rename(projectId, name) {
        const result = await api.update(projectId, { name });
        if (result.kind !== "ok") {
          return {
            ok: false,
            message: result.kind === "refused" ? result.message : "The schema couldn't be renamed.",
          };
        }
        await refresh();
        return { ok: true };
      },

      async duplicate(projectId) {
        const result = await api.duplicate(projectId);
        if (result.kind !== "ok") return null;
        await refresh();
        return result.project;
      },

      async setArchived(projectId, archived) {
        const result = await api.update(projectId, { archived });
        if (result.kind !== "ok") return false;
        await refresh();
        return true;
      },

      async remove(projectId) {
        const result = await api.remove(projectId);
        if (result.kind !== "ok" && result.kind !== "notFound") {
          return {
            ok: false,
            message: result.kind === "refused" ? result.message : "The schema couldn't be deleted.",
          };
        }
        // Gone either way: drop it now, then take the server's list.
        set({ schemas: get().schemas.filter((s) => s.id !== projectId) });
        await refresh();
        return { ok: true };
      },
    };
  });
}

/** Approximate storage, e.g. "812 B", "4.2 KB", "1.3 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
