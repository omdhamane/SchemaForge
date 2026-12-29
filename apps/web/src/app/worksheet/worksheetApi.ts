/**
 * The editor's calls for the SQL Worksheet (feature 018; packages/contracts/openapi/sandbox.v1.yaml).
 * A session starts from the saved revision; a query is `{ queryId, sql }` and goes gateway →
 * orchestrator (which asks the schema engine first) → worker. The client chooses the query ID so
 * it can cancel the query while it runs.
 */
import type { SessionStore } from "@/app/session/sessionStore";
import { createAuthedFetch, type AuthedFetchOptions } from "@/lib/api/authedClient";
import type { components } from "@/lib/api/generated/sandbox";

export type WorksheetSession = components["schemas"]["WorksheetSession"];
export type WorksheetTable = components["schemas"]["WorksheetTable"];
export type WorksheetColumn = components["schemas"]["WorksheetColumn"];
export type WorksheetResult = components["schemas"]["WorksheetResult"];
export type WorksheetPosition = components["schemas"]["WorksheetPosition"];

export type WorksheetFailure =
  | { kind: "signedOut" }
  | { kind: "unavailable" }
  | { kind: "notFound" }
  | {
      kind: "refused";
      status: number;
      code: string;
      message: string;
      reason?: string;
      position?: WorksheetPosition;
      retryAfterSeconds?: number;
    };

export interface WorksheetApi {
  start(projectId: string): Promise<{ kind: "ok"; session: WorksheetSession } | WorksheetFailure>;
  end(projectId: string, sessionId: string, keepalive?: boolean): Promise<void>;
  run(
    projectId: string,
    sessionId: string,
    queryId: string,
    sql: string,
  ): Promise<{ kind: "ok"; result: WorksheetResult } | WorksheetFailure>;
  cancel(projectId: string, sessionId: string, queryId: string): Promise<void>;
}

const base = (projectId: string) =>
  `${window.location.origin}/api/v1/projects/${encodeURIComponent(projectId)}/worksheet-sessions`;

function isPosition(value: unknown): value is WorksheetPosition {
  if (typeof value !== "object" || value === null) return false;
  const p = value as Record<string, unknown>;
  return [p.offset, p.line, p.column].every((n) => Number.isInteger(n));
}

async function failure(response: Response): Promise<WorksheetFailure> {
  if (response.status === 401) return { kind: "signedOut" };
  if (response.status === 404) return { kind: "notFound" };
  let body: { code?: unknown; message?: unknown; reason?: unknown; position?: unknown } = {};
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
    status: response.status,
    code: body.code,
    message: body.message,
    ...(typeof body.reason === "string" ? { reason: body.reason } : {}),
    ...(isPosition(body.position) ? { position: body.position } : {}),
    ...(Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: retry } : {}),
  };
}

export function createWorksheetApi(send: typeof fetch): WorksheetApi {
  const session = (projectId: string, sessionId: string) =>
    `${base(projectId)}/${encodeURIComponent(sessionId)}`;
  return {
    async start(projectId) {
      try {
        const response = await send(base(projectId), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
        if (response.status === 201)
          return { kind: "ok", session: (await response.json()) as WorksheetSession };
        return await failure(response);
      } catch {
        return { kind: "unavailable" };
      }
    },

    async end(projectId, sessionId, keepalive = false) {
      try {
        await send(session(projectId, sessionId), { method: "DELETE", keepalive });
      } catch {
        // The reapers end it within 30 s of expiry anyway.
      }
    },

    async run(projectId, sessionId, queryId, sql) {
      try {
        const response = await send(`${session(projectId, sessionId)}/queries`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ queryId, sql }),
        });
        if (response.status === 200)
          return { kind: "ok", result: (await response.json()) as WorksheetResult };
        return await failure(response);
      } catch {
        return { kind: "unavailable" };
      }
    },

    async cancel(projectId, sessionId, queryId) {
      try {
        await send(`${session(projectId, sessionId)}/queries/${encodeURIComponent(queryId)}`, {
          method: "DELETE",
        });
      } catch {
        // The query's own timeout still stops it.
      }
    },
  };
}

export function createAppWorksheetApi(
  session: SessionStore,
  options: Partial<AuthedFetchOptions> = {},
) {
  return createWorksheetApi(
    createAuthedFetch({
      getToken: () => session.getState().getToken(),
      renew: () => session.getState().renew(),
      ...options,
    }),
  );
}
