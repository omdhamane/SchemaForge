/**
 * Editor store (T029). Holds the document (model + revision), the derived validation issues,
 * the selection, and the canvas focus. The model only changes through `dispatch(command)`.
 *
 * - Dirty state (FR-085) = `revision !== savedRevision`; view-only commands never bump the
 *   revision, so panning/zooming never counts as an unsaved change (FR-087).
 * - Issues are re-derived after every committed change (FR-070); the engine memoizes per model.
 * - Change history (feature 006; FR-010 – FR-015, data-model §1): every committed model change
 *   pushes the state before it onto `past` (at most HISTORY_LIMIT); `undo()` and `redo()` move
 *   between them, restoring the revision so clean/dirty follows. View-only changes, selection and
 *   focus are never recorded; `transaction()` groups several dispatches into one entry; `load()`
 *   clears the history; read-only refuses undo and redo.
 */
import { createContext, useContext, type ReactNode } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { apply, type ApplyResult, type Command } from "@/domain/commands/core";
import { createIdFactory, type IdFactory } from "@/domain/ids";
import { deepFreeze, emptyModel, type Model } from "@/domain/model";
import { historyLabel } from "./history/labels";
import type { Issue, TargetKind, ValidationEngine } from "@/domain/validation/engine";
import { createDefaultValidationEngine } from "@/domain/validation/rules";

export interface Selection {
  kind: TargetKind;
  id: string;
}

/** Most entries kept in the undo history (FR-012); the oldest is dropped first. */
export const HISTORY_LIMIT = 100;

/** A state the history can return to (data-model §1). */
export interface HistoryEntry {
  model: Model;
  revision: number;
  /** Short phrase for the announcement, e.g. "rename table customer" (FR-013). */
  label: string;
  selection: Selection | null;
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
  /** Undo history: states before each change, oldest first. */
  past: readonly HistoryEntry[];
  /** Redo history: states undone, the next one to redo last. */
  future: readonly HistoryEntry[];
  /** Runs `fn`; every model change it dispatches becomes one history entry labelled `label`. */
  transaction<T>(label: string, fn: () => T): T;
  /** Returns to the state before the last change; its label, or null if nothing was undone. */
  undo(): string | null;
  /** Re-applies the last undone change; its label, or null if nothing was redone. */
  redo(): string | null;
  /**
   * Runs `fn` as part of the last history entry (feature 006, FR-018: "Enter adds the next column"
   * joins the rename before it; removing an untouched new column leaves no entry). The entry is
   * relabelled; if the model ends up as it was before the entry, the entry is dropped.
   */
  amendLast<T>(label: string, fn: () => T): T;
}

export type EditorStore = StoreApi<EditorState>;

export interface EditorStoreOptions {
  ids?: IdFactory;
  engine?: ValidationEngine;
  model?: Model;
}

export const selectIsDirty = (state: EditorState): boolean =>
  state.revision !== state.savedRevision;

export const selectCanUndo = (state: EditorState): boolean =>
  state.past.length > 0 && state.readOnlyReason === null;

export const selectCanRedo = (state: EditorState): boolean =>
  state.future.length > 0 && state.readOnlyReason === null;

/** True if an object with this ID exists in the model (for restoring a selection). */
function exists(model: Model, selection: Selection): boolean {
  const { id } = selection;
  return (
    model.schema.tables.some(
      (t) =>
        t.id === id ||
        t.columns.some((c) => c.id === id) ||
        t.primaryKey?.id === id ||
        t.uniqueConstraints.some((u) => u.id === id) ||
        t.indexes.some((i) => i.id === id),
    ) || model.schema.foreignKeys.some((fk) => fk.id === id)
  );
}

export function createEditorStore(options: EditorStoreOptions = {}): EditorStore {
  const ids = options.ids ?? createIdFactory();
  const engine = options.engine ?? createDefaultValidationEngine();
  const initial = options.model ?? emptyModel();

  /** Depth of nested transactions, and the state before the outermost one. */
  let groupDepth = 0;
  let groupStart: HistoryEntry | null = null;

  const snapshot = (label: string): HistoryEntry => {
    const { model, revision, selection } = get();
    return { model, revision, label, selection };
  };

  const record = (entry: HistoryEntry) => {
    const past = [...get().past, entry];
    set({ past: past.length > HISTORY_LIMIT ? past.slice(-HISTORY_LIMIT) : past, future: [] });
  };

  /** Restores `entry`'s model, revision and selection, keeping the current viewport (FR-087). */
  const restore = (entry: HistoryEntry) => {
    const viewport = get().model.layout.viewport;
    const model =
      entry.model.layout.viewport === viewport
        ? entry.model
        : deepFreeze({ ...entry.model, layout: { ...entry.model.layout, viewport } });
    const selection = entry.selection && exists(model, entry.selection) ? entry.selection : null;
    set({ model, revision: entry.revision, issues: engine.validate(model), selection });
  };

  // `set` and `get` are only defined once createStore has run; the helpers above use them lazily.
  let set: StoreApi<EditorState>["setState"];
  let get: StoreApi<EditorState>["getState"];

  return createStore<EditorState>()((setState, getState) => {
    set = setState;
    get = getState;
    return {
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
          const before = !result.viewOnly && groupDepth === 0 ? snapshot("") : null;
          set({
            model: result.model,
            revision: result.revision,
            issues: engine.validate(result.model),
          });
          if (before) record({ ...before, label: historyLabel(command, model, result.model) });
        }
        return result;
      },

      transaction(label, fn) {
        if (groupDepth === 0) groupStart = snapshot(label);
        groupDepth++;
        try {
          return fn();
        } finally {
          groupDepth--;
          if (groupDepth === 0 && groupStart) {
            const start = groupStart;
            groupStart = null;
            if (get().revision !== start.revision) record(start);
          }
        }
      },

      amendLast(label, fn) {
        const last = get().past.at(-1);
        if (!last) return fn();
        groupDepth++;
        try {
          return fn();
        } finally {
          groupDepth--;
          const state = get();
          const same =
            JSON.stringify(state.model.schema) === JSON.stringify(last.model.schema) &&
            JSON.stringify(state.model.layout.tables) === JSON.stringify(last.model.layout.tables);
          const past = state.past.slice(0, -1);
          if (same) {
            // Back where the entry started: no entry, and the revision (clean/dirty) as before it.
            set({
              past,
              future: [],
              revision: last.revision,
              model:
                last.model.layout.viewport === state.model.layout.viewport
                  ? last.model
                  : state.model,
            });
          } else {
            set({ past: [...past, { ...last, label }], future: [] });
          }
        }
      },

      undo() {
        const state = get();
        const entry = state.past.at(-1);
        if (!entry || state.readOnlyReason !== null) return null;
        const current = snapshot(entry.label);
        set({ past: state.past.slice(0, -1), future: [...state.future, current] });
        restore(entry);
        return entry.label;
      },

      redo() {
        const state = get();
        const entry = state.future.at(-1);
        if (!entry || state.readOnlyReason !== null) return null;
        const current = snapshot(entry.label);
        set({ future: state.future.slice(0, -1), past: [...state.past, current] });
        restore(entry);
        return entry.label;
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
          past: [],
          future: [],
        });
      },

      markSaved() {
        set({ savedRevision: get().revision });
      },

      readOnlyReason: null,
      setReadOnly(readOnlyReason) {
        set({ readOnlyReason });
      },

      past: [],
      future: [],
    };
  });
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
