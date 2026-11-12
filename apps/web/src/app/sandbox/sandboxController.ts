/**
 * What "Run in sandbox" does (feature 005, T049; FR-006, contracts/editor-ui.md §1): with no
 * unsaved changes it runs the project's saved revision; with unsaved changes it first asks
 * "Save and run" (default), "Run saved revision" or "Cancel". The panel opens with the run and,
 * when it closes, focus returns to what opened it. A run request never carries SQL (FR-001).
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { Autosave } from "@/app/projects/autosaveController";
import type { DocumentSourceStore } from "@/app/projects/documentSource";
import { selectIsDirty, type EditorStore } from "@/app/store";
import type { RunStore } from "./runStore";

export type DirtyChoice = "saveAndRun" | "runSaved" | "cancel";

export interface SandboxUiState {
  /** The panel is open. */
  open: boolean;
  /** The unsaved-changes question is showing. */
  askingAboutChanges: boolean;
  /** The save before a run failed; the panel shows why instead of a run. */
  saveFailed: boolean;
  request(): void;
  answer(choice: DirtyChoice): Promise<void>;
  close(): void;
}

export type SandboxController = StoreApi<SandboxUiState>;

export function canRunInSandbox(source: DocumentSourceStore): boolean {
  const current = source.getState().source;
  return current.kind === "server" && !current.archived;
}

export function createSandboxController({
  runs,
  editor,
  source,
  autosave,
  doc = document,
}: {
  runs: RunStore;
  editor: EditorStore;
  source: DocumentSourceStore;
  autosave: Pick<Autosave, "getState">;
  doc?: Document;
}): SandboxController {
  let returnFocus: HTMLElement | null = null;

  const store = createStore<SandboxUiState>()((set) => {
    const start = () => {
      const current = source.getState().source;
      if (current.kind !== "server") return;
      set({ open: true, askingAboutChanges: false, saveFailed: false });
      void runs.getState().start(current.projectId, current.baseRevision);
    };

    return {
      open: false,
      askingAboutChanges: false,
      saveFailed: false,

      request() {
        if (!canRunInSandbox(source)) return;
        const active = doc.activeElement;
        returnFocus = active instanceof HTMLElement && active !== doc.body ? active : null;
        if (selectIsDirty(editor.getState())) set({ askingAboutChanges: true });
        else start();
      },

      async answer(choice) {
        set({ askingAboutChanges: false });
        if (choice === "cancel") {
          restoreFocus();
          return;
        }
        if (choice === "saveAndRun") {
          await autosave.getState().saveNow();
          // Saved means the editor has nothing unsaved and the source has the new revision.
          if (selectIsDirty(editor.getState())) {
            set({ open: true, saveFailed: true });
            return;
          }
        }
        start();
      },

      close() {
        runs.getState().close();
        set({ open: false, saveFailed: false });
        restoreFocus();
      },
    };
  });

  function restoreFocus() {
    const target = returnFocus;
    returnFocus = null;
    if (target?.isConnected) queueMicrotask(() => target.focus());
  }

  return store;
}
