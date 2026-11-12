/**
 * The dashboard's project list (feature 004, T064; FR-011, FR-013 – FR-016,
 * contracts/editor-ui.md §3): the two views, the search filter, loading and error states, and the
 * row actions. The list is filtered in the editor (case-insensitive substring of the name).
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { Project, ProjectsApi } from "./projectsApi";

export type ProjectsView = "active" | "archived";

export interface ProjectsState {
  view: ProjectsView;
  query: string;
  status: "loading" | "ready" | "error";
  projects: Project[];
  load(): Promise<void>;
  setView(view: ProjectsView): Promise<void>;
  setQuery(query: string): void;
  rename(projectId: string, name: string): Promise<{ ok: true } | { ok: false; message: string }>;
  setArchived(projectId: string, archived: boolean): Promise<boolean>;
  duplicate(projectId: string): Promise<Project | null>;
}

export type ProjectsStore = StoreApi<ProjectsState>;

/** Newest first by last modified (FR-011). */
const newestFirst = (a: Project, b: Project) => b.updatedAt.localeCompare(a.updatedAt);

/** The projects whose names contain the query, ignoring case (FR-016). */
export function visibleProjects(state: Pick<ProjectsState, "projects" | "query">): Project[] {
  const query = state.query.trim().toLocaleLowerCase();
  const list = query
    ? state.projects.filter((p) => p.name.toLocaleLowerCase().includes(query))
    : state.projects;
  return [...list].sort(newestFirst);
}

export function createProjectsStore(api: ProjectsApi): ProjectsStore {
  let request = 0;
  return createStore<ProjectsState>()((set, get) => ({
    view: "active",
    query: "",
    status: "loading",
    projects: [],

    async load() {
      const mine = ++request;
      set({ status: "loading" });
      const result = await api.list(get().view === "archived");
      if (mine !== request) return;
      set(
        result.kind === "ok"
          ? { status: "ready", projects: result.projects }
          : { status: "error", projects: [] },
      );
    },

    async setView(view) {
      if (view === get().view) return;
      set({ view, projects: [] });
      await get().load();
    },

    setQuery: (query) => set({ query }),

    async rename(projectId, name) {
      const result = await api.update(projectId, { name });
      if (result.kind === "ok") {
        set({ projects: get().projects.map((p) => (p.id === projectId ? result.project : p)) });
        return { ok: true };
      }
      return {
        ok: false,
        message: result.kind === "refused" ? result.message : "The project couldn't be renamed.",
      };
    },

    async setArchived(projectId, archived) {
      const result = await api.update(projectId, { archived });
      if (result.kind !== "ok") return false;
      // It leaves the current view (Projects ⇄ Archived).
      set({ projects: get().projects.filter((p) => p.id !== projectId) });
      return true;
    },

    async duplicate(projectId) {
      const result = await api.duplicate(projectId);
      if (result.kind !== "ok") return null;
      if (get().view === "active") set({ projects: [result.project, ...get().projects] });
      return result.project;
    },
  }));
}
