/**
 * Saving a server project (feature 004, T076; FR-021 – FR-025, research R13).
 *
 * - Autosave 3 s after the last edit, and at the latest 60 s after the first unsaved edit.
 * - One request at a time; an edit made during a save schedules the next one.
 * - Network errors, 5xx and timeouts are retried after 2, 4, 8, 16 and 30 s, then every 30 s
 *   ("Not saved — retrying"); "Saved" is never shown for edits that weren't stored.
 * - A conflict, an archived project or a refused document stops autosave until the user acts.
 * - An ended session keeps the edits and waits for `resume()` after signing in.
 *
 * The revision that was serialized is the one marked saved, so edits made while a request was in
 * flight stay dirty. Nothing is written to browser storage (FR-025).
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import { selectIsDirty, type EditorStore } from "@/app/store";
import { serialize } from "@/domain/serialization/serialize";
import type { DocumentSourceStore } from "./documentSource";
import type { ProjectsApi, SaveOutcome } from "./projectsApi";

export type SaveState =
  /** `at`: when the last save landed; null right after opening. */
  | { kind: "saved"; at: number | null }
  | { kind: "dirty" }
  | { kind: "saving" }
  | { kind: "retrying"; nextAt: number }
  | { kind: "conflict"; latestRevision: number }
  | { kind: "refused"; message: string }
  | { kind: "readOnly" }
  | { kind: "signedOut" };

export interface AutosaveState {
  state: SaveState;
  /** A manual save (Ctrl+S): now, as kind "manual". */
  saveNow(): Promise<void>;
  /** Continues after sign-in, a resolved conflict or a restore. */
  resume(): Promise<void>;
  /** Forgets timers and state; call after loading another project. */
  reset(): void;
  dispose(): void;
}

export type Autosave = StoreApi<AutosaveState>;

export const IDLE_DELAY_MS = 3_000;
export const MAX_DELAY_MS = 60_000;
export const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 30_000];

/** States in which autosave waits for the user instead of saving. */
const HALTED = new Set<SaveState["kind"]>(["conflict", "refused", "readOnly", "signedOut"]);

export function createAutosave({
  editor,
  source,
  api,
  now = () => Date.now(),
}: {
  editor: EditorStore;
  source: DocumentSourceStore;
  api: Pick<ProjectsApi, "save">;
  now?: () => number;
}): Autosave {
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let maxTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let failures = 0;

  const store = createStore<AutosaveState>()(() => ({
    state: { kind: "saved", at: null },
    saveNow: () => run("manual"),
    resume,
    reset,
    dispose,
  }));
  const set = (state: SaveState) => store.setState({ state });

  const server = () => {
    const current = source.getState().source;
    return current.kind === "server" ? current : null;
  };

  function clearTimers() {
    for (const timer of [idleTimer, maxTimer, retryTimer]) if (timer !== null) clearTimeout(timer);
    idleTimer = maxTimer = retryTimer = null;
  }

  function schedule() {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => void run("autosave"), IDLE_DELAY_MS);
    maxTimer ??= setTimeout(() => void run("autosave"), MAX_DELAY_MS);
  }

  function apply(outcome: SaveOutcome, revision: number) {
    switch (outcome.kind) {
      case "saved":
      case "unchanged": {
        failures = 0;
        const latest =
          outcome.kind === "saved" ? outcome.revision.number : outcome.project.latestRevision;
        source.getState().update({ baseRevision: latest, name: outcome.project.name });
        if (editor.getState().revision === revision) {
          editor.getState().markSaved();
          set({ kind: "saved", at: now() });
        } else {
          set({ kind: "dirty" });
          schedule();
        }
        return;
      }
      case "conflict":
        set({ kind: "conflict", latestRevision: outcome.latestRevision });
        return;
      case "archived":
        source.getState().update({ archived: true });
        set({ kind: "readOnly" });
        return;
      case "refused":
      case "tooLarge":
        set({ kind: "refused", message: outcome.message });
        return;
      case "signedOut":
        set({ kind: "signedOut" });
        return;
      case "notFound":
        set({ kind: "refused", message: "This project no longer exists." });
        return;
      case "unavailable": {
        const delay = RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)]!;
        failures += 1;
        set({ kind: "retrying", nextAt: now() + delay });
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void run("autosave");
        }, delay);
      }
    }
  }

  async function run(kind: "manual" | "autosave"): Promise<void> {
    const target = server();
    if (!target || target.archived) return;
    // One request at a time; when it finishes, apply() schedules the next save if needed.
    if (inFlight) return inFlight;
    if (kind === "autosave" && !selectIsDirty(editor.getState())) {
      clearTimers();
      return;
    }
    clearTimers();
    const { model, revision } = editor.getState();
    set({ kind: "saving" });
    inFlight = (async () => {
      const outcome = await api.save(target.projectId, target.baseRevision, kind, serialize(model));
      inFlight = null;
      apply(outcome, revision);
    })();
    return inFlight;
  }

  async function resume(): Promise<void> {
    if (!server()) return;
    failures = 0;
    if (!selectIsDirty(editor.getState())) {
      set({ kind: "saved", at: null });
      return;
    }
    set({ kind: "dirty" });
    await run("autosave");
  }

  function reset() {
    clearTimers();
    failures = 0;
    set(server()?.archived ? { kind: "readOnly" } : { kind: "saved", at: null });
  }

  function dispose() {
    clearTimers();
    unsubscribe();
  }

  // Edits start the timers. View-only commands don't bump the revision, so they never save.
  const unsubscribe = editor.subscribe((next, previous) => {
    if (next.revision === previous.revision || next.revision === next.savedRevision) return;
    const target = server();
    if (!target || target.archived) return;
    const { state } = store.getState();
    if (HALTED.has(state.kind) || state.kind === "retrying") return;
    if (state.kind !== "saving") set({ kind: "dirty" });
    schedule();
  });

  return store;
}
