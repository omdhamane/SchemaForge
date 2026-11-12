/**
 * The editor's calls to the sandbox API (feature 005; packages/contracts/openapi/sandbox.v1.yaml).
 * Requests go through the generated client with the session's access token. A run request carries
 * only the revision (FR-001): there is no way to send SQL from here. Each call returns a small
 * result union, so callers never see HTTP.
 */
import createClient, { type Client } from "openapi-fetch";
import type { SessionStore } from "@/app/session/sessionStore";
import { createAuthedFetch, type AuthedFetchOptions } from "@/lib/api/authedClient";
import type { components, paths } from "@/lib/api/generated/sandbox";

export type Run = components["schemas"]["Run"];
export type RunDetail = components["schemas"]["RunDetail"];
export type Issue = components["schemas"]["Issue"];
type ErrorBody = components["schemas"]["Error"];

export type Refusal = {
  kind: "refused";
  code: string;
  message: string;
  issues?: Issue[];
  retryAfterSeconds?: number;
};

export type Failure =
  { kind: "notFound" } | { kind: "signedOut" } | { kind: "unavailable" } | Refusal;

export interface SandboxApi {
  request(
    projectId: string,
    revision: number | null,
  ): Promise<{ kind: "queued"; run: Run } | Failure>;
  get(
    projectId: string,
    runId: string,
    etag?: string,
  ): Promise<
    | { kind: "ok"; run: RunDetail; etag?: string }
    | { kind: "notModified" }
    | { kind: "expired" }
    | Failure
  >;
  script(
    projectId: string,
    runId: string,
  ): Promise<{ kind: "ok"; text: string } | { kind: "expired" } | Failure>;
  list(projectId: string): Promise<{ kind: "ok"; runs: Run[] } | Failure>;
  cancel(
    projectId: string,
    runId: string,
  ): Promise<{ kind: "ok"; run: Run } | { kind: "expired" } | Failure>;
}

function failure(response: Response, error: ErrorBody | undefined): Failure {
  if (response.status === 404) return { kind: "notFound" };
  if (response.status === 401) return { kind: "signedOut" };
  if (
    !error ||
    (response.status >= 500 &&
      error.code !== "SANDBOX_BUSY" &&
      error.code !== "SANDBOX_UNAVAILABLE")
  ) {
    return { kind: "unavailable" };
  }
  const retry = Number(response.headers.get("retry-after"));
  return {
    kind: "refused",
    code: error.code,
    message: error.message,
    ...(error.issues ? { issues: error.issues } : {}),
    ...(Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: retry } : {}),
  };
}

async function guard<T>(call: () => Promise<T>, unavailable: T): Promise<T> {
  try {
    return await call();
  } catch {
    return unavailable;
  }
}

export function createSandboxApi(client: Client<paths>): SandboxApi {
  const down = { kind: "unavailable" } as const;
  return {
    request: (projectId, revision) =>
      guard(async () => {
        const { data, error, response } = await client.POST(
          "/api/v1/projects/{projectId}/sandbox-runs",
          {
            params: { path: { projectId } },
            body: revision === null ? {} : { revision },
          },
        );
        return data ? { kind: "queued" as const, run: data } : failure(response, error);
      }, down),

    get: (projectId, runId, etag) =>
      guard(async () => {
        const { data, error, response } = await client.GET(
          "/api/v1/projects/{projectId}/sandbox-runs/{runId}",
          {
            params: { path: { projectId, runId } },
            ...(etag ? { headers: { "If-None-Match": etag } } : {}),
          },
        );
        if (response.status === 304) return { kind: "notModified" as const };
        if (response.status === 410) return { kind: "expired" as const };
        const tag = response.headers.get("etag");
        return data
          ? { kind: "ok" as const, run: data, ...(tag ? { etag: tag } : {}) }
          : failure(response, error);
      }, down),

    script: (projectId, runId) =>
      guard(async () => {
        const { data, error, response } = await client.GET(
          "/api/v1/projects/{projectId}/sandbox-runs/{runId}/script",
          {
            params: { path: { projectId, runId } },
            parseAs: "text",
          },
        );
        if (response.status === 410) return { kind: "expired" as const };
        return data !== undefined
          ? { kind: "ok" as const, text: data }
          : failure(
              response,
              (error ? JSON.parse(String(error)) : undefined) as ErrorBody | undefined,
            );
      }, down),

    cancel: (projectId, runId) =>
      guard(async () => {
        const { data, error, response } = await client.POST(
          "/api/v1/projects/{projectId}/sandbox-runs/{runId}/cancel",
          { params: { path: { projectId, runId } } },
        );
        if (response.status === 410) return { kind: "expired" as const };
        return data ? { kind: "ok" as const, run: data } : failure(response, error);
      }, down),

    list: (projectId) =>
      guard(async () => {
        const { data, error, response } = await client.GET(
          "/api/v1/projects/{projectId}/sandbox-runs",
          {
            params: { path: { projectId } },
          },
        );
        return data ? { kind: "ok" as const, runs: data.runs } : failure(response, error);
      }, down),
  };
}

export function createSandboxClient(options: AuthedFetchOptions): Client<paths> {
  return createClient<paths>({
    baseUrl: window.location.origin,
    fetch: createAuthedFetch(options),
  });
}

/** The app's sandbox API, signed in through the app session. */
export function createAppSandboxApi(session: SessionStore): SandboxApi {
  return createSandboxApi(
    createSandboxClient({
      getToken: () => session.getState().getToken(),
      renew: () => session.getState().renew(),
    }),
  );
}
