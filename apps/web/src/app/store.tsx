/**
 * Editor store (T029). Holds the document (model + revision), the derived validation issues,
 * the selection, and the canvas focus. The model only changes through `dispatch(command)`.
 *
 * - Dirty state (FR-085) = `revision !== savedRevision`; view-only commands never bump the
 *   revision, so panning/zooming never counts as an unsaved change (FR-087).
 * - Issues are re-derived after every committed change (FR-070); the engine memoizes per model.
 */
import { createContext, useContext, type ReactNode } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { apply, type ApplyResult, type Command } from "@/domain/commands/core";
import { createIdFactory, type IdFactory } from "@/domain/ids";
import { emptyModel, type Model } from "@/domain/model";
import type { Issue, TargetKind, ValidationEngine } from "@/domain/validation/engine";
import { createDefaultValidationEngine } from "@/domain/validation/rules";

export interface Selection {
  kind: TargetKind;
  id: string;
}

export interface EditorState {
  model: Model;
  revision: number;
  savedRevision: number;
  issues: Issue[];
  selection: Selection | null;
  /** Table holding the canvas's roving tab stop (ui-commands.md focus model). */
  focusedTableId: string | null;
  /** Increments on every load() (new model, opened file) so the canvas can apply the viewport. */
  loadId: number;
  dispatch(command: Command): ApplyResult;
  select(selection: Selection | null): void;
  setFocusedTable(tableId: string | null): void;
  /** Replaces the document (new model, opened file). The result is clean (not dirty). */
  load(model: Model): void;
  /** Records the current revision as saved. */
  markSaved(): void;
  /**
   * When set, model-changing commands are refused with this reason (an archived server project,
   * feature 004 FR-015); view-only commands (pan, zoom) still work. Null: editing allowed.
   */
  readOnlyReason: string | null;
  setReadOnly(reason: string | null): void;
}

export type EditorStore = StoreApi<EditorState>;

export interface EditorStoreOptions {
  ids?: IdFactory;
  engine?: ValidationEngine;
  model?: Model;
}

export const selectIsDirty = (state: EditorState): boolean =>
  state.revision !== state.savedRevision;

export function createEditorStore(options: EditorStoreOptions = {}): EditorStore {
  const ids = options.ids ?? createIdFactory();
  const engine = options.engine ?? createDefaultValidationEngine();
  const initial = options.model ?? emptyModel();

  return createStore<EditorState>()((set, get) => ({
    model: initial,
    revision: 0,
    savedRevision: 0,
    issues: engine.validate(initial),
    selection: null,
    focusedTableId: null,
    loadId: 0,

    dispatch(command) {
      const { model, revision, readOnlyReason } = get();
      const result = apply({ model, revision }, command, { ids });
      if (result.ok && !result.viewOnly && result.model !== model && readOnlyReason !== null) {
        return { ok: false, reason: readOnlyReason, model, revision, viewOnly: false };
      }
      if (result.ok && result.model !== model) {
        set({
          model: result.model,
          revision: result.revision,
          issues: engine.validate(result.model),
        });
      }
      return result;
    },

    select(selection) {
      set({ selection });
    },

    setFocusedTable(focusedTableId) {
      set({ focusedTableId });
    },

    load(model) {
      const revision = get().revision + 1;
      set({
        model,
        revision,
        savedRevision: revision,
        issues: engine.validate(model),
        selection: null,
        focusedTableId: null,
        loadId: get().loadId + 1,
      });
    },

    markSaved() {
      set({ savedRevision: get().revision });
    },

    readOnlyReason: null,
    setReadOnly(readOnlyReason) {
      set({ readOnlyReason });
    },
  }));
}

/** The application's editor store (one per browser tab). */
export const editorStore: EditorStore = createEditorStore();

const EditorStoreContext = createContext<EditorStore>(editorStore);

/** Supplies a specific store (tests, previews); the app uses the default `editorStore`. */
export function EditorStoreProvider({
  store,
  children,
}: {
  store: EditorStore;
  children: ReactNode;
}) {
  return <EditorStoreContext.Provider value={store}>{children}</EditorStoreContext.Provider>;
}

export function useEditorStoreApi(): EditorStore {
  return useContext(EditorStoreContext);
}

/** Subscribes to a slice of editor state. */
export function useEditor<T>(selector: (state: EditorState) => T): T {
  return useStore(useEditorStoreApi(), selector);
}
