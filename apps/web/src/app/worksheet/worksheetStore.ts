/**
 * SQL Worksheet state (features 018, 019; FR-050 – FR-055): one read-only worksheet session for
 * the open server project. Opening the worksheet page starts a session from the saved revision;
 * leaving it, switching project or leaving the page ends it (FR-053). Worksheet tabs and the run
 * history are kept in memory per project for the page's lifetime, never on the server or in
 * browser storage (FR-055).
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import type {
  WorksheetApi,
  WorksheetFailure,
  WorksheetPosition,
  WorksheetResult,
  WorksheetSession,
} from "./worksheetApi";

export interface WorksheetError {
  code: string;
  message: string;
  reason?: string;
  position?: WorksheetPosition;
}

/** What was sent and how it went (feature 019; FR-011). */
export interface QueryDetails {
  queryId: string;
  sql: string;
  /** Offset of the sent text in the tab's SQL, to mark an error's position there. */
  offset: number;
  startedAt: number;
  /** Browser-measured time to the answer; the result's own `elapsedMs` is the server's. */
  durationMs: number | null;
  status: "running" | "succeeded" | "failed" | "cancelled";
}

/** A worksheet tab (feature 019; FR-005): its own SQL, last result or error, and details. */
export interface WorksheetTab {
  id: string;
  title: string;
  sql: string;
  result: WorksheetResult | null;
  error: WorksheetError | null;
  details: QueryDetails | null;
}

/** A run in the page's history (feature 019; FR-012). */
export interface HistoryEntry {
  id: string;
  sql: string;
  startedAt: number;
  durationMs: number | null;
  status: QueryDetails["status"];
  rowCount: number | null;
  errorCode: string | null;
}

/** The text to run and where it sits in the tab (FR-006: selection, else statement at cursor). */
export interface RunTarget {
  sql: string;
  offset: number;
}

export interface WorksheetState {
  open: boolean;
  projectId: string | null;
  phase: "idle" | "starting" | "ready" | "ended" | "failed";
  session: WorksheetSession | null;
  /** Why the session couldn't start or has ended, in words for the user. */
  message: string | null;
  tabs: WorksheetTab[];
  activeTabId: string;
  history: HistoryEntry[];
  /** The running query's ID; Run becomes Cancel while it is set (FR-053). One per page. */
  running: string | null;
  runningTabId: string | null;

  openWorksheet(projectId: string): Promise<void>;
  close(): Promise<void>;
  end(): Promise<void>;
  endOnUnload(): void;
  tick(now?: number): void;
  setSql(sql: string): void;
  newTab(sql?: string): string;
  selectTab(id: string): void;
  renameTab(id: string, title: string): void;
  closeTab(id: string): void;
  reopen(historyId: string): void;
  /** Runs `target`, or the whole SQL of the active tab. */
  run(target?: RunTarget): Promise<void>;
  cancel(): Promise<void>;
}

export type WorksheetStore = StoreApi<WorksheetState>;

const SAMPLE = "SELECT 1;";
/** FR-012: the page keeps the last 50 runs per project. */
export const HISTORY_LIMIT = 50;

export const activeTab = (state: Pick<WorksheetState, "tabs" | "activeTabId">): WorksheetTab =>
  state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0]!;

export function failureText(failure: WorksheetFailure): string {
  switch (failure.kind) {
    case "signedOut":
      return "Your session has ended. Sign in again to use the SQL Worksheet.";
    case "notFound":
      return "This schema doesn't exist, or it isn't yours.";
    case "unavailable":
      return "SchemaForge can't be reached right now. Try again shortly.";
    default:
      break;
  }
  switch (failure.code) {
    case "MODEL_INVALID":
      return "The saved revision has errors. Fix them and save before opening the worksheet.";
    case "SANDBOX_BUSY":
    case "SANDBOX_UNAVAILABLE":
      return `The sandbox is busy. Try again${failure.retryAfterSeconds ? ` in ${failure.retryAfterSeconds} seconds` : " shortly"}.`;
    case "PROJECT_ARCHIVED":
      return "This schema is archived. Restore it to use the SQL Worksheet.";
    default:
      return failure.message;
  }
}

const ENDED: Record<string, string> = {
  closed: "This worksheet session has ended.",
  expired: "This worksheet session expired after 15 minutes.",
  lost: "This worksheet session was lost when the sandbox restarted.",
};

interface ProjectMemory {
  tabs: WorksheetTab[];
  activeTabId: string;
  history: HistoryEntry[];
  counter: number;
}

export function createWorksheetStore(deps: {
  api: WorksheetApi;
  now?: () => number;
  newId?: () => string;
}): WorksheetStore {
  const now = deps.now ?? (() => Date.now());
  const newId = deps.newId ?? (() => crypto.randomUUID());
  /** FR-055 / feature 019: tabs and history of each project, for the page's lifetime only. */
  const memory = new Map<string, ProjectMemory>();

  const blankTab = (id: string, n: number, sql = ""): WorksheetTab => ({
    id,
    title: `Worksheet ${n}`,
    sql,
    result: null,
    error: null,
    details: null,
  });

  const firstMemory = (): ProjectMemory => {
    const id = newId();
    return { tabs: [blankTab(id, 1, SAMPLE)], activeTabId: id, history: [], counter: 1 };
  };

  return createStore<WorksheetState>()((set, get) => {
    const fresh = {
      session: null,
      message: null,
      running: null,
      runningTabId: null,
    } satisfies Partial<WorksheetState>;
    const initial = firstMemory();

    /** Writes tabs / history back to the project's memory as they change. */
    const remember = (patch: Partial<Pick<WorksheetState, "tabs" | "activeTabId" | "history">>) => {
      set(patch);
      const { projectId, tabs, activeTabId, history } = get();
      if (!projectId) return;
      const counter = memory.get(projectId)?.counter ?? tabs.length;
      memory.set(projectId, { tabs, activeTabId, history, counter });
    };

    const updateTab = (id: string, patch: Partial<WorksheetTab>) =>
      remember({ tabs: get().tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) });

    const addHistory = (entry: HistoryEntry) =>
      remember({
        history: [entry, ...get().history.filter((h) => h.id !== entry.id)].slice(0, HISTORY_LIMIT),
      });

    const endedBy = (reason: keyof typeof ENDED) =>
      set({ phase: "ended", message: ENDED[reason] ?? ENDED.closed!, running: null });

    const active = () => {
      const { session, phase, projectId } = get();
      return session && phase === "ready" && projectId ? { session, projectId } : null;
    };

    const start = async (projectId: string) => {
      const kept = memory.get(projectId) ?? firstMemory();
      memory.set(projectId, kept);
      set({
        ...fresh,
        projectId,
        phase: "starting",
        tabs: kept.tabs,
        activeTabId: kept.activeTabId,
        history: kept.history,
      });
      const result = await deps.api.start(projectId);
      if (get().projectId !== projectId || !get().open) {
        if (result.kind === "ok") await deps.api.end(projectId, result.session.id);
        return;
      }
      if (result.kind !== "ok") {
        set({ phase: "failed", message: failureText(result) });
        return;
      }
      set({ phase: "ready", session: result.session });
    };

    return {
      open: false,
      projectId: null,
      phase: "idle",
      tabs: initial.tabs,
      activeTabId: initial.activeTabId,
      history: [],
      ...fresh,

      async openWorksheet(projectId) {
        set({ open: true });
        get().tick();
        const { phase, projectId: current } = get();
        if (current === projectId && (phase === "ready" || phase === "starting")) return;
        if (current && current !== projectId) await get().end();
        await start(projectId);
      },

      async close() {
        set({ open: false });
        await get().end();
        set({ phase: "idle", projectId: null, ...fresh });
      },

      async end() {
        const current = active();
        if (!current) return;
        endedBy("closed");
        await deps.api.end(current.projectId, current.session.id);
      },

      endOnUnload() {
        const current = active();
        if (!current) return;
        void deps.api.end(current.projectId, current.session.id, true);
        endedBy("closed");
      },

      tick(at = now()) {
        const session = get().session;
        if (get().phase === "ready" && session && Date.parse(session.expiresAt) <= at)
          endedBy("expired");
      },

      setSql(sql) {
        updateTab(get().activeTabId, { sql });
      },

      newTab(sql = "") {
        const id = newId();
        const projectId = get().projectId;
        const counter =
          (projectId ? memory.get(projectId)?.counter : undefined) ?? get().tabs.length;
        const n = counter + 1;
        if (projectId) {
          const kept = memory.get(projectId);
          if (kept) kept.counter = n;
        }
        remember({ tabs: [...get().tabs, blankTab(id, n, sql)], activeTabId: id });
        return id;
      },

      selectTab(id) {
        if (get().tabs.some((t) => t.id === id)) remember({ activeTabId: id });
      },

      renameTab(id, title) {
        const name = title.trim().slice(0, 60);
        if (name) updateTab(id, { title: name });
      },

      closeTab(id) {
        const { tabs, activeTabId, runningTabId } = get();
        if (id === runningTabId) return;
        const index = tabs.findIndex((t) => t.id === id);
        if (index < 0) return;
        const rest = tabs.filter((t) => t.id !== id);
        if (rest.length === 0) {
          get().newTab();
          remember({ tabs: get().tabs.filter((t) => t.id !== id) });
          return;
        }
        const next = activeTabId === id ? rest[Math.min(index, rest.length - 1)]!.id : activeTabId;
        remember({ tabs: rest, activeTabId: next });
      },

      reopen(historyId) {
        const entry = get().history.find((h) => h.id === historyId);
        if (entry) get().newTab(entry.sql);
      },

      async run(target) {
        get().tick();
        const current = active();
        if (!current || get().running) return;
        const tab = activeTab(get());
        const sql = target?.sql ?? tab.sql;
        const offset = target?.offset ?? 0;
        if (sql.trim().length === 0) {
          updateTab(tab.id, {
            error: { code: "QUERY_NOT_ALLOWED", message: "Type a query to run." },
            result: null,
          });
          return;
        }
        const queryId = newId();
        const startedAt = now();
        const details: QueryDetails = {
          queryId,
          sql,
          offset,
          startedAt,
          durationMs: null,
          status: "running",
        };
        set({ running: queryId, runningTabId: tab.id });
        updateTab(tab.id, { error: null, details });
        const reply = await deps.api.run(current.projectId, current.session.id, queryId, sql);
        if (get().session?.id !== current.session.id || get().running !== queryId) return;
        const durationMs = Math.max(0, now() - startedAt);
        const finish = (patch: Partial<WorksheetTab>, status: QueryDetails["status"]) => {
          set({ running: null, runningTabId: null });
          updateTab(tab.id, { ...patch, details: { ...details, durationMs, status } });
          addHistory({
            id: queryId,
            sql,
            startedAt,
            durationMs,
            status,
            rowCount: patch.result?.rowCount ?? null,
            errorCode: patch.error?.code ?? null,
          });
        };
        if (reply.kind === "ok") {
          finish({ result: reply.result, error: null }, "succeeded");
          return;
        }
        if (reply.kind !== "refused") {
          finish(
            { result: null, error: { code: "UNAVAILABLE", message: failureText(reply) } },
            "failed",
          );
          return;
        }
        const { code, message, reason, position } = reply;
        finish(
          {
            result: null,
            error: {
              code,
              message:
                reply.retryAfterSeconds && reply.status !== 422
                  ? `${message} Try again in ${reply.retryAfterSeconds} seconds.`
                  : message,
              ...(reason ? { reason } : {}),
              ...(position ? { position } : {}),
            },
          },
          code === "QUERY_CANCELLED" ? "cancelled" : "failed",
        );
        if (code === "WORKSHEET_SESSION_ENDED") endedBy("closed");
      },

      async cancel() {
        const current = active();
        const queryId = get().running;
        if (!current || !queryId) return;
        await deps.api.cancel(current.projectId, current.session.id, queryId);
      },
    };
  });
}
