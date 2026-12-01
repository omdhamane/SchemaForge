/**
 * Opening and leaving server projects (feature 004, T064, T078, T086, T088; FR-020, FR-023,
 * FR-031, US6). A revision is loaded through the editor's own parser (`safeParse`), exactly like a
 * local file, so there is one parser in the editor (research R12).
 */
import type { UiStore } from "@/app/ui";
import type { EditorStore } from "@/app/store";
import { emptyModel } from "@/domain/model";
import { safeParse } from "@/domain/serialization/parse";
import { serialize } from "@/domain/serialization/serialize";
import type { Autosave } from "./autosaveController";
import type { DocumentSourceStore } from "./documentSource";
import type { Project, ProjectsApi } from "./projectsApi";

export type OpenResult =
  | { kind: "opened"; project: Project }
  | { kind: "notFound" }
  | { kind: "signedOut" }
  | { kind: "unavailable" }
  | { kind: "unreadable"; message: string };

const COPY_SUFFIX = " (copy)";

/** "<name> (copy)", cutting the name to 93 code points first (data-model §3, same as the server). */
export function copyName(name: string): string {
  const points = [...name];
  const stem = points.length <= 100 - COPY_SUFFIX.length ? name : points.slice(0, 93).join("");
  return `${stem.trimEnd()}${COPY_SUFFIX}`;
}

/**
 * `name`, or "<name> (2)", "<name> (3)", … : the first that no project in `taken` has (compared
 * case-insensitively, trimmed), cut to the 100 code points the server allows (feature 007 FR-006).
 */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.trim().toLowerCase()));
  const base = name.trim();
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const suffix = ` (${i})`;
    const points = [...base];
    const stem =
      points.length <= 100 - suffix.length ? base : points.slice(0, 100 - suffix.length).join("");
    const candidate = `${stem.trimEnd()}${suffix}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

export interface ProjectSessionDeps {
  api: ProjectsApi;
  editor: EditorStore;
  ui: UiStore;
  source: DocumentSourceStore;
  autosave: Autosave;
  navigate(path: string, options?: { replace?: boolean }): void;
}

export function createProjectSession({
  api,
  editor,
  ui,
  source,
  autosave,
  navigate,
}: ProjectSessionDeps) {
  const open = async (projectId: string): Promise<OpenResult> => {
    const found = await api.get(projectId);
    if (found.kind !== "ok") return found.kind === "refused" ? { kind: "unavailable" } : found;
    const project = found.project;
    const document = await api.document(projectId, project.latestRevision);
    if (document.kind !== "ok")
      return document.kind === "refused" ? { kind: "unavailable" } : document;
    const parsed = safeParse(new TextEncoder().encode(document.text));
    if (!parsed.ok) return { kind: "unreadable", message: parsed.message };
    editor.getState().load(parsed.model);
    ui.getState().setFileName(null);
    source.getState().setServer({
      projectId: project.id,
      name: project.name,
      baseRevision: project.latestRevision,
      archived: project.archived,
    });
    autosave.getState().reset();
    return { kind: "opened", project };
  };

  return {
    open,

    /** "New project" (FR-012): revision 1 is the editor's empty model. */
    async createNew(name: string) {
      const created = await api.create(name, "create", serialize(emptyModel()));
      if (created.kind === "ok") navigate(`/projects/${created.project.id}`);
      return created;
    },

    /** "Import file" (FR-017): the file already passed the MVP 1 checks in the editor. */
    async importFile(name: string, text: string) {
      const created = await api.create(name, "import", text);
      if (created.kind === "ok") navigate(`/projects/${created.project.id}`);
      return created;
    },

    /**
     * "Import SQL" (feature 007 FR-006): always a new project. The server allows duplicate names,
     * so the name is made unique against every project of the user (archived ones too); the
     * import never takes an existing project's name or ID.
     */
    async importSql(name: string, text: string) {
      const [active, archived] = await Promise.all([api.list(false), api.list(true)]);
      if (active.kind !== "ok") return active;
      if (archived.kind !== "ok") return archived;
      const taken = [...active.projects, ...archived.projects].map((p) => p.name);
      const created = await api.create(uniqueName(name, taken), "import", text);
      if (created.kind === "ok") navigate(`/projects/${created.project.id}`);
      return created;
    },

    /** Conflict → "Save as copy" (FR-023): a new project with the local model, opened at once. */
    async saveAsCopy() {
      const current = source.getState().source;
      if (current.kind !== "server") return null;
      const { model, revision } = editor.getState();
      const created = await api.create(copyName(current.name), "create", serialize(model));
      if (created.kind !== "ok") return created;
      source.getState().setServer({
        projectId: created.project.id,
        name: created.project.name,
        baseRevision: created.project.latestRevision,
        archived: false,
      });
      if (editor.getState().revision === revision) editor.getState().markSaved();
      autosave.getState().reset();
      void autosave.getState().resume();
      navigate(`/projects/${created.project.id}`);
      return created;
    },

    /** Conflict → "Reload latest", after the user confirmed discarding the local changes. */
    async reloadLatest() {
      const current = source.getState().source;
      return current.kind === "server" ? open(current.projectId) : null;
    },

    /** Restore a revision (FR-031): a new latest revision on the server, then load it. */
    async restore(number: number) {
      const current = source.getState().source;
      if (current.kind !== "server") return null;
      const outcome = await api.restore(current.projectId, number, current.baseRevision);
      if (outcome.kind === "saved" || outcome.kind === "unchanged") await open(current.projectId);
      return outcome;
    },

    /** Leaves the server project for a local model (Open / New in the editor, US6). */
    leave() {
      if (source.getState().source.kind === "server") {
        source.getState().setLocal();
        autosave.getState().reset();
        navigate("/editor");
      }
    },
  };
}

export type ProjectSession = ReturnType<typeof createProjectSession>;
