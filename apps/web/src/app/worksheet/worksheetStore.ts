/**
 * SQL Worksheet state (feature 018; FR-050 – FR-055): one read-only worksheet session for the
 * open server project, shown on the worksheet page (`/projects/<id>/worksheet`). Opening the page
 * starts a session from the saved revision; leaving it, switching project or leaving the site ends
 * it (FR-053). The worksheet tabs (name and SQL) and the query history are kept in memory per
 * project for the page's lifetime, never on the server or in browser storage (FR-055).
 *
 * Each tab runs its own query: the selection, or the statement at the cursor, which the page
 * passes to `run`. A refusal's position is relative to that SQL, so the tab keeps where it began.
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

export type QueryStatus = "running" | "succeeded" | "failed" | "cancelled";

/** One query run in this page, for Query details and History. */
export interface QueryRecord {
  queryId: string;
  tabId: string;
  tabName: string;
  sql: string;
  revision: number;
  startedAt: number;
  /** The database's time for a result, else the time the browser waited; null while running. */
  elapsedMs: number | null;
  status: QueryStatus;
  rowCount: number | null;
  columnCount: number | null;
  truncated: WorksheetResult["truncated"];
  error: WorksheetError | null;
}

export interface WorksheetTab {
  id: string;
  name: string;
  sql: string;
  /** The running query's ID; Run becomes Cancel while it is set (FR-053). */
  running: string | null;
  result: WorksheetResult | null;
  error: WorksheetError | null;
  /** Where the last run SQL began in `sql`, to place a refusal's position. */
  runFrom: number;
  /** The tab's last query (running or finished). */
  lastQueryId: string | null;
}

export interface RunTarget {
  sql: string;
  from: number;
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
  /** Newest first. */
  history: QueryRecord[];

  openWorksheet(projectId: string): Promise<void>;
  close(): Promise<void>;
  end(): Promise<void>;
  endOnUnload(): void;
  tick(now?: number): void;
  setSql(sql: string, tabId?: string): void;
  /** Runs `target` (default: the whole SQL of the active tab) in the active tab. */
  run(target?: RunTarget): Promise<void>;
  cancel(tabId?: string): Promise<void>;
  newTab(sql?: string): string;
  selectTab(tabId: string): void;
  renameTab(tabId: string, name: string): void;
  closeTab(tabId: string): void;
}

export type WorksheetStore = StoreApi<WorksheetState>;

const SAMPLE = "SELECT 1;";
const HISTORY_LIMIT = 100;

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
  tabs: Array<Pick<WorksheetTab, "id" | "name" | "sql">>;
  activeTabId: string;
  history: QueryRecord[];
  counter: number;
}

export function createWorksheetStore(deps: {
  api: WorksheetApi;
  now?: () => number;
  newId?: () => string;
}): WorksheetStore {
  const now = deps.now ?? (() => Date.now());
  const newId = deps.newId ?? (() => crypto.randomUUID());
  /** FR-055: each project's tabs and history, for the page's lifetime only. */
  const memory = new Map<string, ProjectMemory>();
  let tabSeq = 0;
  const tabId = () => `ws-${++tabSeq}`;

  const blankTab = (id: string, name: string, sql: string): WorksheetTab => ({
    id,
    name,
    sql,
    running: null,
    result: null,
    error: null,
    runFrom: 0,
    lastQueryId: null,
  });

  const remembered = (projectId: string): ProjectMemory => {
    let entry = memory.get(projectId);
    if (!entry) {
      const id = tabId();
      entry = {
        tabs: [{ id, name: "Worksheet 1", sql: SAMPLE }],
        activeTabId: id,
        history: [],
        counter: 1,
      };
      memory.set(projectId, entry);
    }
    return entry;
  };

  return createStore<WorksheetState>()((set, get) => {
    const fresh = { session: null, message: null } satisfies Partial<WorksheetState>;

    const save = () => {
      const { projectId, tabs, activeTabId, history } = get();
      if (!projectId) return;
      const entry = remembered(projectId);
      entry.tabs = tabs.map(({ id, name, sql }) => ({ id, name, sql }));
      entry.activeTabId = activeTabId;
      entry.history = history;
    };

    const updateTab = (id: string, patch: Partial<WorksheetTab>) =>
      set({ tabs: get().tabs.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)) });

    const updateRecord = (queryId: string, patch: Partial<QueryRecord>) => {
      set({
        history: get().history.map((r) => (r.queryId === queryId ? { ...r, ...patch } : r)),
      });
      save();
    };

    const endedBy = (reason: keyof typeof ENDED) => {
      const stopped = new Set(get().tabs.flatMap((t) => (t.running ? [t.running] : [])));
      set({
        phase: "ended",
        message: ENDED[reason] ?? ENDED.closed!,
        tabs: get().tabs.map((t) => (t.running ? { ...t, running: null } : t)),
        history: get().history.map((r) =>
          stopped.has(r.queryId) && r.status === "running"
            ? { ...r, status: "cancelled", elapsedMs: now() - r.startedAt }
            : r,
        ),
      });
    };

    const active = () => {
      const { session, phase, projectId } = get();
      return session && phase === "ready" && projectId ? { session, projectId } : null;
    };

    const start = async (projectId: string) => {
      const entry = remembered(projectId);
      set({
        ...fresh,
        projectId,
        phase: "starting",
        tabs: entry.tabs.map((t) => blankTab(t.id, t.name, t.sql)),
        activeTabId: entry.activeTabId,
        history: entry.history,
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

    const initial = blankTab("ws-0", "Worksheet 1", SAMPLE);

    return {
      open: false,
      projectId: null,
      phase: "idle",
      tabs: [initial],
      activeTabId: initial.id,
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
        const blank = blankTab("ws-0", "Worksheet 1", SAMPLE);
        set({
          phase: "idle",
          projectId: null,
          tabs: [blank],
          activeTabId: blank.id,
          history: [],
          ...fresh,
        });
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

      setSql(sql, id = get().activeTabId) {
        updateTab(id, { sql });
        save();
      },

      async run(target) {
        get().tick();
        const current = active();
        const tab = get().tabs.find((t) => t.id === get().activeTabId);
        if (!current || !tab || tab.running) return;
        const sql = target ? target.sql : tab.sql;
        const from = target ? target.from : 0;
        if (sql.trim().length === 0) {
          updateTab(tab.id, {
            error: { code: "QUERY_NOT_ALLOWED", message: "Type a query to run." },
            result: null,
            runFrom: from,
          });
          return;
        }
        const queryId = newId();
        const startedAt = now();
        updateTab(tab.id, { running: queryId, error: null, runFrom: from, lastQueryId: queryId });
        set({
          history: [
            {
              queryId,
              tabId: tab.id,
              tabName: tab.name,
              sql,
              revision: current.session.revision,
              startedAt,
              elapsedMs: null,
              status: "running" as const,
              rowCount: null,
              columnCount: null,
              truncated: null,
              error: null,
            },
            ...get().history,
          ].slice(0, HISTORY_LIMIT),
        });
        save();
        const reply = await deps.api.run(current.projectId, current.session.id, queryId, sql);
        const waited = now() - startedAt;
        const still = get().tabs.find((t) => t.id === tab.id);
        if (get().session?.id !== current.session.id || still?.running !== queryId) {
          if (get().history.some((r) => r.queryId === queryId && r.status === "running"))
            updateRecord(queryId, { status: "cancelled", elapsedMs: waited });
          return;
        }
        if (reply.kind === "ok") {
          updateTab(tab.id, { running: null, result: reply.result, error: null });
          updateRecord(queryId, {
            status: "succeeded",
            elapsedMs: reply.result.elapsedMs,
            rowCount: reply.result.rowCount,
            columnCount: reply.result.columns.length,
            truncated: reply.result.truncated,
          });
          return;
        }
        let error: WorksheetError;
        if (reply.kind !== "refused") {
          error = { code: "UNAVAILABLE", message: failureText(reply) };
        } else {
          const { code, message, reason, position } = reply;
          error = {
            code,
            message:
              reply.retryAfterSeconds && reply.status !== 422
                ? `${message} Try again in ${reply.retryAfterSeconds} seconds.`
                : message,
            ...(reason ? { reason } : {}),
            ...(position ? { position } : {}),
          };
        }
        updateTab(tab.id, { running: null, result: null, error });
        updateRecord(queryId, {
          status: error.code === "QUERY_CANCELLED" ? "cancelled" : "failed",
          elapsedMs: waited,
          error,
        });
        if (error.code === "WORKSHEET_SESSION_ENDED") endedBy("closed");
      },

      async cancel(id = get().activeTabId) {
        const current = active();
        const queryId = get().tabs.find((t) => t.id === id)?.running;
        if (!current || !queryId) return;
        await deps.api.cancel(current.projectId, current.session.id, queryId);
      },

      newTab(sql = "") {
        const projectId = get().projectId;
        const entry = projectId ? remembered(projectId) : null;
        const taken = new Set(get().tabs.map((t) => t.name));
        let number = entry ? entry.counter + 1 : get().tabs.length + 1;
        while (taken.has(`Worksheet ${number}`)) number++;
        if (entry) entry.counter = number;
        const tab = blankTab(tabId(), `Worksheet ${number}`, sql);
        set({ tabs: [...get().tabs, tab], activeTabId: tab.id });
        save();
        return tab.id;
      },

      selectTab(id) {
        if (!get().tabs.some((t) => t.id === id)) return;
        set({ activeTabId: id });
        save();
      },

      renameTab(id, name) {
        const trimmed = name.trim().slice(0, 60);
        if (!trimmed) return;
        updateTab(id, { name: trimmed });
        save();
      },

      closeTab(id) {
        const tabs = get().tabs;
        const index = tabs.findIndex((t) => t.id === id);
        if (index < 0) return;
        const closing = tabs[index]!;
        if (closing.running) void get().cancel(id);
        const rest = tabs.filter((t) => t.id !== id);
        if (rest.length === 0) {
          set({ tabs: [] });
          get().newTab(SAMPLE);
          return;
        }
        const activeTabId =
          get().activeTabId === id ? rest[Math.min(index, rest.length - 1)]!.id : get().activeTabId;
        set({ tabs: rest, activeTabId });
        save();
      },
    };
  });
}

/** The active tab (there is always one). */
export const selectActiveTab = (state: WorksheetState): WorksheetTab =>
  state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0]!;
