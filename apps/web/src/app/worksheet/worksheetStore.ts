/**
 * SQL Worksheet state (feature 018; FR-050 – FR-055): one read-only worksheet session for the
 * open server project. Opening the dialog starts a session from the saved revision; closing it,
 * switching project or leaving the page ends it (FR-053). The SQL text is kept in memory per
 * project for the page's lifetime, never on the server or in browser storage (FR-055).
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

export interface WorksheetState {
  open: boolean;
  projectId: string | null;
  phase: "idle" | "starting" | "ready" | "ended" | "failed";
  session: WorksheetSession | null;
  /** Why the session couldn't start or has ended, in words for the user. */
  message: string | null;
  sql: string;
  /** The running query's ID; Run becomes Cancel while it is set (FR-053). */
  running: string | null;
  result: WorksheetResult | null;
  error: WorksheetError | null;

  openDialog(projectId: string): Promise<void>;
  close(): Promise<void>;
  end(): Promise<void>;
  endOnUnload(): void;
  tick(now?: number): void;
  setSql(sql: string): void;
  run(): Promise<void>;
  cancel(): Promise<void>;
}

export type WorksheetStore = StoreApi<WorksheetState>;

const SAMPLE = "SELECT 1;";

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

export function createWorksheetStore(deps: {
  api: WorksheetApi;
  now?: () => number;
  newId?: () => string;
}): WorksheetStore {
  const now = deps.now ?? (() => Date.now());
  const newId = deps.newId ?? (() => crypto.randomUUID());
  /** FR-055: the SQL of each project, for the page's lifetime only. */
  const texts = new Map<string, string>();

  return createStore<WorksheetState>()((set, get) => {
    const fresh = {
      session: null,
      message: null,
      running: null,
      result: null,
      error: null,
    } satisfies Partial<WorksheetState>;

    const endedBy = (reason: keyof typeof ENDED) =>
      set({ phase: "ended", message: ENDED[reason] ?? ENDED.closed!, running: null });

    const active = () => {
      const { session, phase, projectId } = get();
      return session && phase === "ready" && projectId ? { session, projectId } : null;
    };

    const start = async (projectId: string) => {
      set({ ...fresh, projectId, phase: "starting", sql: texts.get(projectId) ?? SAMPLE });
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
      sql: SAMPLE,
      ...fresh,

      async openDialog(projectId) {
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
        const projectId = get().projectId;
        if (projectId) texts.set(projectId, sql);
        set({ sql });
      },

      async run() {
        get().tick();
        const current = active();
        if (!current || get().running) return;
        const sql = get().sql;
        if (sql.trim().length === 0) {
          set({
            error: { code: "QUERY_NOT_ALLOWED", message: "Type a query to run." },
            result: null,
          });
          return;
        }
        const queryId = newId();
        set({ running: queryId, error: null });
        const reply = await deps.api.run(current.projectId, current.session.id, queryId, sql);
        if (get().session?.id !== current.session.id || get().running !== queryId) return;
        if (reply.kind === "ok") {
          set({ running: null, result: reply.result, error: null });
          return;
        }
        if (reply.kind !== "refused") {
          set({
            running: null,
            result: null,
            error: { code: "UNAVAILABLE", message: failureText(reply) },
          });
          return;
        }
        const { code, message, reason, position } = reply;
        set({
          running: null,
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
        });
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
