/**
 * File commands that know about server projects (feature 004, T077, T088; FR-020 – FR-025,
 * FR-053, US6).
 *
 * - Save (Ctrl+S) on a server project saves a revision (kind "manual"); on a local model it is the
 *   MVP 1 file save, unchanged.
 * - "Save to file…" always writes a local file and never touches the server project: its unsaved
 *   server changes stay unsaved, so autosave still stores them.
 * - New model and Open on a server project ask about unsaved changes first, then continue with a
 *   local model in /editor.
 * - "Revision history…" opens the revision panel of the open server project.
 */
import type { CommandRegistry } from "./commands";
import { DEFAULT_FILE_NAME, isAbort, type FileService } from "./fileService/fileService";
import type { Autosave } from "./projects/autosaveController";
import type { DocumentSourceStore } from "./projects/documentSource";
import type { FileActions } from "./registerFileCommands";
import type { EditorStore } from "./store";
import type { UiStore } from "./ui";
import { schemaFileName } from "@/domain/export/fileName";
import { emptyModel } from "@/domain/model";
import { serialize } from "@/domain/serialization/serialize";

export interface ProjectAwareDeps {
  local: FileActions;
  /** The same local actions without their own unsaved-changes question (already asked). */
  localWithoutAsking: FileActions;
  editor: EditorStore;
  ui: UiStore;
  files: FileService;
  source: DocumentSourceStore;
  autosave: Autosave;
  confirmDiscard(): Promise<boolean>;
  navigate(path: string): void;
}

/** File actions that switch between the local and the server path. */
export function createProjectAwareFileActions(deps: ProjectAwareDeps): FileActions & {
  saveToFile(): Promise<void>;
} {
  const onServer = () => deps.source.getState().source.kind === "server";
  const leaveServer = () => {
    deps.source.getState().setLocal();
    deps.autosave.getState().reset();
    deps.navigate("/editor");
  };

  return {
    async newModel() {
      if (!onServer()) return deps.local.newModel();
      if (!(await deps.confirmDiscard())) return;
      deps.editor.getState().load(emptyModel());
      deps.files.forget();
      deps.ui.getState().setFileName(null);
      leaveServer();
    },

    async open() {
      if (!onServer()) return deps.local.open();
      if (!(await deps.confirmDiscard())) return;
      const before = deps.editor.getState().loadId;
      await deps.localWithoutAsking.open();
      // Only a file that was actually opened replaces the project.
      if (deps.editor.getState().loadId !== before) leaveServer();
    },

    async save(saveAs) {
      if (onServer() && !saveAs) return deps.autosave.getState().saveNow();
      return deps.local.save(saveAs);
    },

    async saveToFile() {
      const current = deps.source.getState().source;
      const suggestedName =
        current.kind === "server"
          ? schemaFileName({ kind: "server", projectName: current.name }, "schemaforge.json")
          : (deps.ui.getState().fileName ?? DEFAULT_FILE_NAME);
      const saved = await deps.files.save(serialize(deps.editor.getState().model), {
        saveAs: true,
        suggestedName,
      });
      // A local model now has a file name; a server project stays as it was (US6 AS2).
      if (saved && current.kind === "local") deps.ui.getState().setFileName(saved.name);
    },
  };
}

export function registerProjectCommands(
  registry: CommandRegistry,
  actions: { saveToFile(): Promise<void>; openHistory(): void },
  source: DocumentSourceStore,
  ui?: UiStore,
): () => void {
  const offs = [
    registry.register({
      id: "model.saveToFile",
      title: "Save to file…",
      shortcuts: [],
      scope: "global",
      run: () => {
        actions.saveToFile().catch((error: unknown) => {
          if (isAbort(error)) return;
          console.error(error);
          ui?.getState().openAlert({
            title: "Couldn't save",
            message:
              error instanceof Error && error.message
                ? error.message
                : "Something went wrong. Try again.",
          });
        });
      },
    }),
    registry.register({
      id: "project.history",
      title: "Revision history…",
      shortcuts: [],
      scope: "global",
      isEnabled: () => source.getState().source.kind === "server",
      run: actions.openHistory,
    }),
  ];
  return () => offs.forEach((off) => off());
}
