/**
 * The sandbox panel's state (feature 005, T049; FR-020, FR-051, contracts/editor-ui.md §2): the
 * current run, refusals, the script, and polling. While the run is unfinished it is polled every
 * second with If-None-Match (so an unchanged run costs a 304); polling stops when the run is
 * final, the panel closes or the tab is hidden, and resumes when the tab is visible again. Each
 * status change is announced once, for the panel's polite live region.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { Refusal, Run, RunDetail, SandboxApi } from "./sandboxApi";

export const POLL_MS = 1000;

const FINAL = new Set<RunDetail["status"]>(["succeeded", "failed", "timedOut", "cancelled"]);

export function statusText(
  run: Pick<RunDetail, "status" | "queuePosition" | "limitReached">,
): string {
  switch (run.status) {
    case "queued":
      return run.queuePosition ? `Queued — position ${run.queuePosition}` : "Queued";
    case "running":
      return "Running…";
    case "succeeded":
      return "Succeeded";
    case "failed":
      return "Failed";
    case "timedOut":
      return run.limitReached ? `Timed out — ${run.limitReached}` : "Timed out";
    default:
      return "Cancelled";
  }
}

const statusWord: Record<RunDetail["status"], string> = {
  queued: "queued",
  running: "running",
  succeeded: "succeeded",
  failed: "failed",
  timedOut: "timed out",
  cancelled: "cancelled",
};

export interface RunState {
  projectId: string | null;
  run: RunDetail | null;
  refusal: Refusal | { kind: "unavailable" | "notFound" | "signedOut" | "expired" } | null;
  script: string | null;
  /** The project's runs for the History tab: null until asked for. */
  history: { kind: "loading" } | { kind: "ok"; runs: Run[] } | { kind: "error" } | null;
  /** A cancel request is on its way. */
  cancelling: boolean;
  announcement: string;
  /** Changes only when the announcement does, so the live region speaks once per change. */
  announcementId: number;
  start(projectId: string, revision: number | null): Promise<void>;
  open(projectId: string, runId: string): Promise<void>;
  loadScript(): Promise<void>;
  loadHistory(projectId: string): Promise<void>;
  cancel(): Promise<void>;
  close(): void;
}

export type RunStore = StoreApi<RunState>;

export function createRunStore(api: SandboxApi, doc: Document = document): RunStore {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let etag: string | undefined;
  let active = false;

  const store = createStore<RunState>()((set, get) => {
    const announce = (run: RunDetail) => {
      const text = `Sandbox run ${statusWord[run.status]}`;
      if (get().announcement !== text)
        set({ announcement: text, announcementId: get().announcementId + 1 });
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      const run = get().run;
      if (!active || !run || FINAL.has(run.status) || doc.visibilityState === "hidden") return;
      timer = setTimeout(() => void poll(), POLL_MS);
    };

    const poll = async () => {
      const { projectId, run } = get();
      if (!active || !projectId || !run) return;
      const result = await api.get(projectId, run.id, etag);
      if (!active) return;
      if (result.kind === "ok") {
        etag = result.etag;
        set({ run: result.run });
        announce(result.run);
      } else if (result.kind !== "notModified") {
        set({ refusal: result.kind === "refused" ? result : { kind: result.kind } });
        return;
      }
      schedule();
    };

    doc.addEventListener("visibilitychange", () => {
      if (doc.visibilityState === "visible") schedule();
      else if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    });

    return {
      projectId: null,
      run: null,
      refusal: null,
      script: null,
      history: null,
      cancelling: false,
      announcement: "",
      announcementId: 0,

      async start(projectId, revision) {
        active = true;
        etag = undefined;
        set({ projectId, run: null, refusal: null, script: null });
        const result = await api.request(projectId, revision);
        if (result.kind !== "queued") {
          set({ refusal: result.kind === "refused" ? result : { kind: result.kind } });
          return;
        }
        const run: RunDetail = { ...result.run, log: [], result: null };
        set({ run });
        announce(run);
        schedule();
      },

      async open(projectId, runId) {
        active = true;
        etag = undefined;
        set({ projectId, run: null, refusal: null, script: null });
        const result = await api.get(projectId, runId);
        if (result.kind === "ok") {
          etag = result.etag;
          set({ run: result.run });
          schedule();
        } else if (result.kind !== "notModified") {
          set({ refusal: result.kind === "refused" ? result : { kind: result.kind } });
        }
      },

      async loadScript() {
        const { projectId, run, script } = get();
        if (!projectId || !run || script !== null) return;
        const result = await api.script(projectId, run.id);
        if (result.kind === "ok") set({ script: result.text });
      },

      async loadHistory(projectId) {
        set({ history: { kind: "loading" } });
        const result = await api.list(projectId);
        set({
          history: result.kind === "ok" ? { kind: "ok", runs: result.runs } : { kind: "error" },
        });
      },

      async cancel() {
        const { projectId, run, cancelling } = get();
        if (!projectId || !run || cancelling || FINAL.has(run.status)) return;
        set({ cancelling: true });
        const result = await api.cancel(projectId, run.id);
        set({ cancelling: false });
        const current = get().run;
        if (result.kind === "ok" && current?.id === result.run.id) {
          const next = { ...current, ...result.run };
          set({ run: next });
          announce(next);
          schedule();
        } else if (result.kind !== "ok") {
          set({ refusal: result.kind === "refused" ? result : { kind: result.kind } });
        }
      },

      close() {
        active = false;
        if (timer) clearTimeout(timer);
        timer = null;
      },
    };
  });
  return store;
}
