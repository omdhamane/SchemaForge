/**
 * "Try API" state (feature 013; US1 – US4): one sandbox API session for the open server project.
 * Opening the dialog starts a session from the saved revision; closing it, switching project or
 * leaving the page ends it (FR-005). The session also ends by itself 15 minutes after it started.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import { bodyTemplate, buildRequest, endpointsOf, pretty, type Endpoint } from "./endpoints";
import type { ApiFailure, ApiSession, TryApiApi } from "./tryApiApi";

export interface TryApiResponse {
  status: number;
  elapsedMs: number;
  body: string;
  bytes: number;
}

export interface TryApiState {
  open: boolean;
  projectId: string | null;
  phase: "idle" | "starting" | "ready" | "ended" | "failed";
  session: ApiSession | null;
  /** Why the session couldn't start or has ended, in words for the user. */
  message: string | null;
  endpoints: Endpoint[];
  endpointId: string | null;
  key: string;
  query: string;
  body: string;
  sending: boolean;
  formError: string | null;
  response: TryApiResponse | null;

  openDialog(projectId: string): Promise<void>;
  /** Closes the dialog and ends the session. */
  close(): Promise<void>;
  /** Ends the session and keeps the dialog open. */
  end(): Promise<void>;
  /** Ends the session as the page goes away (a keepalive request). */
  endOnUnload(): void;
  /** Marks the session ended when its 15 minutes are up. */
  tick(now?: number): void;
  selectEndpoint(id: string): void;
  setField(field: "key" | "query" | "body", value: string): void;
  send(): Promise<void>;
  downloadOpenApi(): Promise<void>;
}

export type TryApiStore = StoreApi<TryApiState>;

export function failureText(failure: ApiFailure): string {
  switch (failure.kind) {
    case "signedOut":
      return "Your session has ended. Sign in again to try the API.";
    case "notFound":
      return "This schema doesn't exist, or it isn't yours.";
    case "unavailable":
      return "SchemaForge can't be reached right now. Try again shortly.";
    default:
      break;
  }
  switch (failure.code) {
    case "MODEL_INVALID":
      return "The saved revision has errors. Fix them and save before trying the API.";
    case "SANDBOX_BUSY":
    case "SANDBOX_UNAVAILABLE":
      return `The sandbox is busy. Try again${failure.retryAfterSeconds ? ` in ${failure.retryAfterSeconds} seconds` : " shortly"}.`;
    case "PROJECT_ARCHIVED":
      return "This schema is archived. Restore it to try the API.";
    default:
      return failure.message;
  }
}

const ENDED: Record<string, string> = {
  closed: "This API session has ended.",
  expired: "This API session expired after 15 minutes.",
  lost: "This API session was lost when the sandbox restarted.",
};

export function createTryApiStore(deps: {
  api: TryApiApi;
  download(blob: Blob, fileName: string): void;
  /** Download name for `extension` (feature 017: the sanitized schema name). */
  fileName?(extension: string): string;
  now?: () => number;
}): TryApiStore {
  const now = deps.now ?? (() => Date.now());
  return createStore<TryApiState>()((set, get) => {
    const fresh = {
      session: null,
      endpoints: [],
      endpointId: null,
      key: "",
      query: "",
      body: "",
      sending: false,
      formError: null,
      response: null,
      message: null,
    } satisfies Partial<TryApiState>;

    const endedBy = (reason: keyof typeof ENDED) =>
      set({ phase: "ended", message: ENDED[reason] ?? ENDED.closed!, sending: false });

    const active = () => {
      const { session, phase, projectId } = get();
      return session && phase === "ready" && projectId ? { session, projectId } : null;
    };

    const start = async (projectId: string) => {
      set({ ...fresh, projectId, phase: "starting" });
      const result = await deps.api.start(projectId);
      if (get().projectId !== projectId || !get().open) {
        // Closed while starting: end what was started.
        if (result.kind === "ok") await deps.api.end(projectId, result.session.id);
        return;
      }
      if (result.kind !== "ok") {
        set({ phase: "failed", message: failureText(result) });
        return;
      }
      const endpoints = endpointsOf(result.session);
      set({ phase: "ready", session: result.session, endpoints });
      if (endpoints[0]) get().selectEndpoint(endpoints[0].id);
    };

    return {
      open: false,
      projectId: null,
      phase: "idle",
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

      selectEndpoint(id) {
        const endpoint = get().endpoints.find((e) => e.id === id);
        if (!endpoint) return;
        const table = get().session?.tables.find((t) => t.path === endpoint.path);
        set({
          endpointId: id,
          body: endpoint.needsBody ? bodyTemplate(table, endpoint.kind) : "",
          formError: null,
        });
      },

      setField(field, value) {
        set({ [field]: value, formError: null } as Partial<TryApiState>);
      },

      async send() {
        get().tick();
        const current = active();
        const endpoint = get().endpoints.find((e) => e.id === get().endpointId);
        if (!current || !endpoint || get().sending) return;
        const built = buildRequest(endpoint, get());
        if (!built.ok) {
          set({ formError: built.message });
          return;
        }
        set({ sending: true, formError: null });
        const reply = await deps.api.send(current.projectId, current.session.id, built);
        if (get().session?.id !== current.session.id) return;
        if (reply.kind !== "reply") {
          set({
            sending: false,
            formError: "SchemaForge can't be reached right now. Try again shortly.",
          });
          return;
        }
        set({
          sending: false,
          response: {
            status: reply.status,
            elapsedMs: reply.elapsedMs,
            body: pretty(reply.text),
            bytes: new TextEncoder().encode(reply.text).length,
          },
        });
        if (reply.status === 410) endedBy(/expired/i.test(reply.text) ? "expired" : "closed");
      },

      async downloadOpenApi() {
        const current = active();
        if (!current) return;
        const result = await deps.api.openapi(current.projectId, current.session.id);
        if (result.kind !== "ok") {
          set({ formError: failureText(result) });
          return;
        }
        deps.download(
          new Blob([result.text], { type: "application/json" }),
          deps.fileName?.("openapi.json") ?? "schema.openapi.json",
        );
      },
    };
  });
}
