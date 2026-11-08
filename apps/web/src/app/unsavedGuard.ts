/**
 * Unsaved-change guard (T076, FR-085, FR-087). Dirty = `revision !== savedRevision`; view-only
 * commands (pan, zoom) never bump the revision, so they never trigger the guard.
 * - `confirmDiscard()` asks before New model / Open (UnsavedChangesDialog answers the question);
 * - `installBeforeUnload()` makes the browser confirm closing or reloading the page.
 */
import { selectIsDirty, type EditorStore } from "./store";
import type { UiStore } from "./ui";

export function createUnsavedGuard(editor: EditorStore, ui: UiStore) {
  return {
    /** Resolves true if there is nothing to lose or the user chose to discard changes. */
    async confirmDiscard(): Promise<boolean> {
      if (!selectIsDirty(editor.getState())) return true;
      return ui.getState().askDiscard();
    },

    /** Registers the beforeunload prompt; returns a function that removes it. */
    installBeforeUnload(win: Window = window): () => void {
      const onBeforeUnload = (event: BeforeUnloadEvent) => {
        if (!selectIsDirty(editor.getState())) return;
        event.preventDefault();
        // Required by some browsers to show the prompt; the text itself is not displayed.
        event.returnValue = "";
      };
      win.addEventListener("beforeunload", onBeforeUnload);
      return () => win.removeEventListener("beforeunload", onBeforeUnload);
    },
  };
}
