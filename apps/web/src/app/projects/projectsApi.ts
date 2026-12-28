/**
 * The editor's calls to the projects API (feature 004; packages/contracts/openapi/projects.v1.yaml).
 * Requests go through the generated client with the session's access token (renewed once on a
 * 401, see authedClient.ts). Each call returns a small result union, so callers never see HTTP.
 */
import type { SessionStore } from "@/app/session/sessionStore";
import type { components } from "@/lib/api/generated/projects";
import { createProjectsClient, type ProjectsClient } from "@/lib/api/projectsClient";

export type Project = components["schemas"]["Project"];
export type Revision = components["schemas"]["Revision"];
/** Feature 015: a project with its counts and size, for Manage schemas. */
export type ProjectOverview = components["schemas"]["ProjectOverview"];
type ErrorBody = components["schemas"]["Error"];

/** Failures every call can have. */
export type Failure =
  | { kind: "notFound" }
  | { kind: "signedOut" }
  /** No answer, a 5xx or a timeout: the caller may retry. */
  | { kind: "unavailable" }
  | { kind: "refused"; code: string; message: string; path?: string };

export type Result<T> = ({ kind: "ok" } & T) | Failure;

export type SaveOutcome =
  | { kind: "saved"; project: Project; revision: Revision }
  | { kind: "unchanged"; project: Project }
  | { kind: "conflict"; latestRevision: number }
  | { kind: "archived" }
  | { kind: "tooLarge"; message: string }
  | Failure;

export interface ProjectsApi {
  list(archived: boolean): Promise<Result<{ projects: Project[] }>>;
  create(
    name: string,
    kind: "create" | "import",
    document: string,
  ): Promise<Result<{ project: Project }>>;
  get(projectId: string): Promise<Result<{ project: Project }>>;
  update(
    projectId: string,
    change: { name?: string; archived?: boolean },
  ): Promise<Result<{ project: Project }>>;
  duplicate(projectId: string): Promise<Result<{ project: Project }>>;
  document(projectId: string, number: number): Promise<Result<{ text: string }>>;
  revisions(
    projectId: string,
    before?: number,
  ): Promise<Result<{ revisions: Revision[]; nextBefore: number | null }>>;
  save(
    projectId: string,
    baseRevision: number,
    kind: "manual" | "autosave",
    document: string,
  ): Promise<SaveOutcome>;
  restore(projectId: string, number: number, baseRevision: number): Promise<SaveOutcome>;
  /** Feature 015: every project (active and archived) with counts and size. */
  overview(): Promise<Result<{ projects: ProjectOverview[] }>>;
  /** Feature 015: permanent delete of the project, its revisions, runs and worksheet sessions. */
  remove(projectId: string): Promise<Result<object>>;
}

function failure(status: number, error: ErrorBody | undefined): Failure {
  if (
    status === 404 &&
    (error?.code === "PROJECT_NOT_FOUND" || error?.code === "REVISION_NOT_FOUND")
  ) {
    return { kind: "notFound" };
  }
  if (status === 401) return { kind: "signedOut" };
  if (status >= 500 || !error) return { kind: "unavailable" };
  return {
    kind: "refused",
    code: error.code,
    message: error.message,
    ...(error.path ? { path: error.path } : {}),
  };
}

function saveFailure(status: number, error: ErrorBody | undefined): SaveOutcome {
  if (status === 409 && error?.code === "REVISION_CONFLICT") {
    return { kind: "conflict", latestRevision: error.latestRevision ?? 0 };
  }
  if (status === 409 && error?.code === "PROJECT_ARCHIVED") return { kind: "archived" };
  if (status === 413) return { kind: "tooLarge", message: "The model is larger than 10 MB." };
  return failure(status, error);
}

/** Network errors (fetch rejects) count as "unavailable". */
async function guard<T>(call: () => Promise<T>, unavailable: T): Promise<T> {
  try {
    return await call();
  } catch {
    return unavailable;
  }
}

const RAW = { "content-type": "application/json" };
const raw = (body: unknown) => body as string;

export function createProjectsApi(client: ProjectsClient): ProjectsApi {
  const down: Failure = { kind: "unavailable" };
  return {
    list: (archived) =>
      guard(async () => {
        const { data, error, response } = await client.GET("/api/v1/projects", {
          params: { query: { archived } },
        });
        return data ? { kind: "ok", projects: data.projects } : failure(response.status, error);
      }, down),

    overview: () =>
      guard(async () => {
        const { data, error, response } = await client.GET("/api/v1/projects/overview", {});
        return data ? { kind: "ok", projects: data.projects } : failure(response.status, error);
      }, down),

    remove: (projectId) =>
      guard(async () => {
        const { error, response } = await client.DELETE("/api/v1/projects/{projectId}", {
          params: { path: { projectId } },
        });
        return response.status === 204 ? { kind: "ok" } : failure(response.status, error);
      }, down),

    create: (name, kind, document) =>
      guard(async () => {
        const { data, error, response } = await client.POST("/api/v1/projects", {
          params: { query: { name, kind } },
          body: document as never,
          bodySerializer: raw,
          headers: RAW,
        });
        return data ? { kind: "ok", project: data } : failure(response.status, error);
      }, down),

    get: (projectId) =>
      guard(async () => {
        const { data, error, response } = await client.GET("/api/v1/projects/{projectId}", {
          params: { path: { projectId } },
        });
        return data ? { kind: "ok", project: data } : failure(response.status, error);
      }, down),

    update: (projectId, change) =>
      guard(async () => {
        const { data, error, response } = await client.PATCH("/api/v1/projects/{projectId}", {
          params: { path: { projectId } },
          body: change,
        });
        return data ? { kind: "ok", project: data } : failure(response.status, error);
      }, down),

    duplicate: (projectId) =>
      guard(async () => {
        const { data, error, response } = await client.POST(
          "/api/v1/projects/{projectId}/duplicate",
          {
            params: { path: { projectId } },
          },
        );
        return data ? { kind: "ok", project: data } : failure(response.status, error);
      }, down),

    document: (projectId, number) =>
      guard(async () => {
        const { data, error, response } = await client.GET(
          "/api/v1/projects/{projectId}/revisions/{number}/document",
          { params: { path: { projectId, number } }, parseAs: "text" },
        );
        return data !== undefined
          ? { kind: "ok", text: data }
          : failure(
              response.status,
              (error ? JSON.parse(String(error)) : undefined) as ErrorBody | undefined,
            );
      }, down),

    revisions: (projectId, before) =>
      guard(async () => {
        const { data, error, response } = await client.GET(
          "/api/v1/projects/{projectId}/revisions",
          {
            params: { path: { projectId }, query: before === undefined ? {} : { before } },
          },
        );
        return data
          ? { kind: "ok", revisions: data.revisions, nextBefore: data.nextBefore ?? null }
          : failure(response.status, error);
      }, down),

    save: (projectId, baseRevision, kind, document) =>
      guard(async (): Promise<SaveOutcome> => {
        const { data, error, response } = await client.POST(
          "/api/v1/projects/{projectId}/revisions",
          {
            params: { path: { projectId }, query: { baseRevision, kind } },
            body: document as never,
            bodySerializer: raw,
            headers: RAW,
          },
        );
        if (!data) return saveFailure(response.status, error);
        return data.unchanged || !data.revision
          ? { kind: "unchanged", project: data.project }
          : { kind: "saved", project: data.project, revision: data.revision };
      }, down),

    restore: (projectId, number, baseRevision) =>
      guard(async (): Promise<SaveOutcome> => {
        const { data, error, response } = await client.POST(
          "/api/v1/projects/{projectId}/revisions/{number}/restore",
          { params: { path: { projectId, number } }, body: { baseRevision } },
        );
        if (!data) return saveFailure(response.status, error);
        return data.revision
          ? { kind: "saved", project: data.project, revision: data.revision }
          : { kind: "unchanged", project: data.project };
      }, down),
  };
}

/** The app's projects API, signed in through the app session. */
export function createAppProjectsApi(session: SessionStore, fetchImpl?: typeof fetch): ProjectsApi {
  return createProjectsApi(
    createProjectsClient({
      getToken: () => session.getState().getToken(),
      renew: () => session.getState().renew(),
      ...(fetchImpl ? { fetchImpl } : {}),
    }),
  );
}
