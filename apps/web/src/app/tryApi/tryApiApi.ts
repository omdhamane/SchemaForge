/**
 * The editor's calls for "Try API" (feature 013; packages/contracts/openapi/sandbox.v1.yaml). A
 * session starts from the saved revision; calls are structured (method, table, key, query, JSON
 * body) and go gateway → orchestrator → worker. Nothing here sends SQL.
 */
import type { SessionStore } from "@/app/session/sessionStore";
import { createAuthedFetch, type AuthedFetchOptions } from "@/lib/api/authedClient";
import type { components } from "@/lib/api/generated/sandbox";

export type ApiSession = components["schemas"]["ApiSession"];
export type ApiTable = components["schemas"]["ApiTable"];

export type ApiFailure =
  | { kind: "signedOut" }
  | { kind: "unavailable" }
  | { kind: "notFound" }
  | { kind: "refused"; code: string; message: string; retryAfterSeconds?: number };

export interface ApiReply {
  kind: "reply";
  status: number;
  text: string;
  elapsedMs: number;
}

export interface TryApiApi {
  start(projectId: string): Promise<{ kind: "ok"; session: ApiSession } | ApiFailure>;
  end(projectId: string, sessionId: string, keepalive?: boolean): Promise<void>;
  openapi(projectId: string, sessionId: string): Promise<{ kind: "ok"; text: string } | ApiFailure>;
  /** `path` is relative to the session, for example `rest/person?limit=5`. */
  send(
    projectId: string,
    sessionId: string,
    request: { method: string; path: string; body: string | null },
  ): Promise<ApiReply | { kind: "unavailable" }>;
}

const base = (projectId: string) =>
  `${window.location.origin}/api/v1/projects/${encodeURIComponent(projectId)}/api-sessions`;

async function failure(response: Response): Promise<ApiFailure> {
  if (response.status === 401) return { kind: "signedOut" };
  if (response.status === 404) return { kind: "notFound" };
  let body: { code?: unknown; message?: unknown } = {};
  try {
    body = (await response.json()) as typeof body;
  } catch {
    return { kind: "unavailable" };
  }
  if (typeof body.code !== "string" || typeof body.message !== "string")
    return { kind: "unavailable" };
  const retry = Number(response.headers.get("retry-after"));
  return {
    kind: "refused",
    code: body.code,
    message: body.message,
    ...(Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: retry } : {}),
  };
}

export function createTryApiApi(
  send: typeof fetch,
  now: () => number = () => performance.now(),
): TryApiApi {
  return {
    async start(projectId) {
      try {
        const response = await send(base(projectId), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
        if (response.status === 201)
          return { kind: "ok", session: (await response.json()) as ApiSession };
        return await failure(response);
      } catch {
        return { kind: "unavailable" };
      }
    },

    async end(projectId, sessionId, keepalive = false) {
      try {
        await send(`${base(projectId)}/${encodeURIComponent(sessionId)}`, {
          method: "DELETE",
          keepalive,
        });
      } catch {
        // The reapers end it within 30 s of expiry anyway.
      }
    },

    async openapi(projectId, sessionId) {
      try {
        const response = await send(
          `${base(projectId)}/${encodeURIComponent(sessionId)}/openapi.json`,
        );
        if (response.ok) return { kind: "ok", text: await response.text() };
        return await failure(response);
      } catch {
        return { kind: "unavailable" };
      }
    },

    async send(projectId, sessionId, request) {
      const started = now();
      try {
        const response = await send(
          `${base(projectId)}/${encodeURIComponent(sessionId)}/${request.path}`,
          {
            method: request.method,
            ...(request.body !== null
              ? { headers: { "content-type": "application/json" }, body: request.body }
              : {}),
          },
        );
        const text = await response.text();
        return {
          kind: "reply",
          status: response.status,
          text,
          elapsedMs: Math.max(0, Math.round(now() - started)),
        };
      } catch {
        return { kind: "unavailable" };
      }
    },
  };
}

export function createAppTryApi(session: SessionStore, options: Partial<AuthedFetchOptions> = {}) {
  return createTryApiApi(
    createAuthedFetch({
      getToken: () => session.getState().getToken(),
      renew: () => session.getState().renew(),
      ...options,
    }),
  );
}
