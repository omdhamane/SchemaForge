/**
 * The feature 004 route table (research R8, contracts/api.md §1 – §2). Routing, limits, the
 * Origin check and the access-token check only: throttling, ownership and every business rule
 * live in the services (Constitution II.4).
 *
 * | Path                                         | Upstream         | Access token | Cookie |
 * | POST /api/v1/auth/{sign-up,sign-in,refresh,sign-out} | identity-service | no    | passed |
 * | GET  /api/v1/auth/me                         | identity-service | required     | passed |
 * | GET, POST, PATCH /api/v1/projects, /api/v1/projects/* | project-service | required | dropped |
 * | DELETE /api/v1/projects/:id (feature 015) | sandbox-orchestrator, then project-service | required | dropped |
 * | POST, GET /api/v1/projects/:id/sandbox-runs[/:runId[/script, /cancel]] | sandbox-orchestrator | required | dropped |
 * | POST /api/v1/projects/:id/api-sessions; GET, DELETE …/:sessionId; GET …/openapi.json; GET, POST …/rest/:table; GET, PATCH, DELETE …/rest/:table/:key | sandbox-orchestrator | required | dropped |
 * | POST /api/v1/projects/:id/worksheet-sessions; GET, DELETE …/:sessionId; POST …/queries; DELETE …/queries/:queryId | sandbox-orchestrator | required | dropped |
 *
 * The sandbox routes (feature 005, research R15) are more specific than the projects wildcard, so
 * the router picks them first. Run requests have their own per-client limit; reads and cancel
 * share the projects limit, because the editor polls a run once a second.
 *
 * API sessions (feature 013, ADR-0017) have their own per-client limit and a longer upstream
 * timeout: a start waits for the sandbox to create the database (up to about 45 s).
 *
 * SQL Worksheet sessions (feature 018, ADR-0018) are forwarded the same way, with their own
 * per-client limit; a query waits for its 30 s timeout at most. The gateway never reads the SQL:
 * the orchestrator and the schema engine check it.
 *
 * Anything else under /api is answered 404 by the server's not-found handler.
 */
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sendError } from "./errors.js";
import { originAllowed } from "./origin.js";
import type { Telemetry } from "./telemetry.js";
import { CLIENT_ADDRESS_HEADER, type Upstream, type UpstreamResult } from "./upstreamProxy.js";
import type { UserAuth } from "./userAuth.js";

/** Identity bodies are small JSON objects (contracts/api.md §1). */
export const AUTH_BODY_LIMIT = 64 * 1024;
/** A sandbox run request is `{ "revision": n | null }` (feature 005, contracts/api.md §1). */
export const SANDBOX_BODY_LIMIT = 1024;
/** A call of an API session's generated API carries a JSON body of at most 64 KB (feature 013, FR-020). */
export const SANDBOX_API_BODY_LIMIT = 64 * 1024;
/** A worksheet query is `{ queryId, sql }`; the orchestrator limits the SQL to 100 KB (feature 018). */
export const WORKSHEET_QUERY_BODY_LIMIT = 256 * 1024;

declare module "fastify" {
  interface FastifyRequest {
    /** Which upstream served the request, for the request log line. */
    upstream?: string;
  }
}

export interface Mvp2Routes {
  identity: Upstream;
  projects: Upstream;
  userAuth: UserAuth;
  authRateLimitPerMinute: number;
  projectRateLimitPerMinute: number;
  identityUrl: string | undefined;
  projectUrl: string | undefined;
  sandbox: Upstream;
  sandboxUrl: string | undefined;
  sandboxRateLimitPerMinute: number;
  /** Feature 013: the orchestrator again, with the API sessions' longer timeout. */
  sandboxApi: Upstream;
  sandboxApiRateLimitPerMinute: number;
  /** Feature 018: the SQL Worksheet's per-client limit. */
  worksheetRateLimitPerMinute: number;
  telemetry: Telemetry;
}

/** Request headers passed to an upstream; everything else is dropped. */
function forwardedHeaders(
  request: FastifyRequest,
  extra: Record<string, string>,
  { cookie, authorization }: { cookie: boolean; authorization: boolean },
): Record<string, string> {
  const headers: Record<string, string> = { "x-request-id": request.id, ...extra };
  const type = request.headers["content-type"];
  if (type) headers["content-type"] = type;
  if (authorization && request.headers.authorization) {
    headers.authorization = request.headers.authorization;
  }
  if (cookie && request.headers.cookie) headers.cookie = request.headers.cookie;
  return headers;
}

function sendResult(request: FastifyRequest, reply: FastifyReply, result: UpstreamResult) {
  if (result.kind === "timeout") return sendError(request, reply, 504, "UPSTREAM_TIMEOUT");
  if (result.kind === "unavailable") return sendError(request, reply, 503, "SERVICE_UNAVAILABLE");
  for (const [name, value] of Object.entries(result.headers)) reply.header(name, value);
  return reply.code(result.status).send(result.body);
}

export async function registerMvp2Routes(app: FastifyInstance, options: Mvp2Routes): Promise<void> {
  const proxy = async (
    request: FastifyRequest,
    reply: FastifyReply,
    upstream: Upstream,
    name: string,
    baseUrl: string | undefined,
    rules: { cookie: boolean; authorization: boolean; clientAddress: boolean },
  ) => {
    request.upstream = name;
    const path = request.url.split("?")[0] ?? request.url;
    const call = request.serverSpan?.startEngineCall(
      path,
      baseUrl ?? "http://unconfigured",
      request.method,
    );
    const extra: Record<string, string> = { ...call?.headers };
    if (rules.clientAddress) extra[CLIENT_ADDRESS_HEADER] = request.ip;
    const body = Buffer.isBuffer(request.body) ? request.body : undefined;
    const result = await upstream.forward({
      method: request.method,
      url: request.url,
      ...(body ? { body } : {}),
      headers: forwardedHeaders(request, extra, rules),
    });
    call?.end(result.kind === "response" ? result.status : result.kind);
    return sendResult(request, reply, result);
  };

  /** Origin first, then (when required) the access token; nothing is forwarded on refusal. */
  const guard = (requireToken: boolean) => async (request: FastifyRequest, reply: FastifyReply) => {
    if (!originAllowed(request)) return sendError(request, reply, 403, "ORIGIN_REFUSED");
    if (requireToken) {
      const check = await options.userAuth.check(request.headers.authorization);
      if (!check.ok) return sendError(request, reply, 401, check.code);
    }
    return undefined;
  };

  const traced = (scope: FastifyInstance) => {
    scope.addHook("onRequest", async (request) => {
      request.serverSpan = options.telemetry.startServerSpan({
        method: request.method,
        path: request.url.split("?")[0] ?? request.url,
        route: request.routeOptions.url ?? "unknown",
        headers: request.headers,
        correlationId: request.id,
      });
    });
    scope.addHook("onResponse", async (request, reply) => {
      request.serverSpan?.end(reply.statusCode);
    });
  };

  // Identity: its own scope, so its rate limit is separate from projects and the engine.
  await app.register(async (scope) => {
    traced(scope);
    await scope.register(rateLimit, {
      max: options.authRateLimitPerMinute,
      timeWindow: 60_000,
      errorResponseBuilder: (_request, context) => ({ statusCode: 429, ttl: context.ttl }),
    });
    const identityRules = { cookie: true, authorization: false, clientAddress: true };
    for (const name of ["sign-up", "sign-in", "refresh", "sign-out"]) {
      scope.post(
        `/api/v1/auth/${name}`,
        { bodyLimit: AUTH_BODY_LIMIT, preHandler: guard(false) },
        (request, reply) =>
          proxy(request, reply, options.identity, "identity", options.identityUrl, identityRules),
      );
    }
    scope.get("/api/v1/auth/me", { preHandler: guard(true) }, (request, reply) =>
      proxy(request, reply, options.identity, "identity", options.identityUrl, {
        cookie: true,
        authorization: true,
        clientAddress: true,
      }),
    );
  });

  // Projects: every method the contract uses, on the collection and below it.
  await app.register(async (scope) => {
    traced(scope);
    await scope.register(rateLimit, {
      max: options.projectRateLimitPerMinute,
      timeWindow: 60_000,
      errorResponseBuilder: (_request, context) => ({ statusCode: 429, ttl: context.ttl }),
    });
    const projectRules = { cookie: false, authorization: true, clientAddress: false };
    for (const url of ["/api/v1/projects", "/api/v1/projects/*"]) {
      scope.route({
        method: ["GET", "POST", "PATCH"],
        url,
        preHandler: guard(true),
        handler: (request, reply) =>
          proxy(request, reply, options.projects, "projects", options.projectUrl, projectRules),
      });
    }
    // Feature 015: a permanent delete first ends the caller's sandbox runs and API sessions of the
    // project (owner-scoped at the orchestrator, best effort: a failure is logged and never blocks
    // the delete), then deletes the project and its revisions at project-service.
    scope.delete<{ Params: { projectId: string } }>(
      "/api/v1/projects/:projectId",
      { preHandler: guard(true) },
      async (request, reply) => {
        const sandbox = await options.sandbox.forward({
          method: "DELETE",
          url: `/api/v1/projects/${encodeURIComponent(request.params.projectId)}/sandbox`,
          headers: forwardedHeaders(request, {}, { cookie: false, authorization: true }),
        });
        if (sandbox.kind !== "response" || sandbox.status !== 204) {
          request.log.warn(
            {
              correlationId: request.id,
              sandbox: sandbox.kind === "response" ? sandbox.status : sandbox.kind,
            },
            "project delete: sandbox cleanup failed",
          );
        }
        return proxy(
          request,
          reply,
          options.projects,
          "projects",
          options.projectUrl,
          projectRules,
        );
      },
    );
  });

  // Sandbox runs (feature 005): run requests with their own limit, reads and cancel with the
  // projects limit. Same header rules as projects: the user's token, no cookie.
  const sandboxRules = { cookie: false, authorization: true, clientAddress: false };
  const RUNS = "/api/v1/projects/:projectId/sandbox-runs";
  const toSandbox = (request: FastifyRequest, reply: FastifyReply) =>
    proxy(request, reply, options.sandbox, "sandbox", options.sandboxUrl, sandboxRules);
  await app.register(async (scope) => {
    traced(scope);
    await scope.register(rateLimit, {
      max: options.sandboxRateLimitPerMinute,
      timeWindow: 60_000,
      errorResponseBuilder: (_request, context) => ({ statusCode: 429, ttl: context.ttl }),
    });
    scope.post(RUNS, { bodyLimit: SANDBOX_BODY_LIMIT, preHandler: guard(true) }, toSandbox);
  });
  await app.register(async (scope) => {
    traced(scope);
    await scope.register(rateLimit, {
      max: options.projectRateLimitPerMinute,
      timeWindow: 60_000,
      errorResponseBuilder: (_request, context) => ({ statusCode: 429, ttl: context.ttl }),
    });
    scope.get(RUNS, { preHandler: guard(true) }, toSandbox);
    scope.get(`${RUNS}/:runId`, { preHandler: guard(true) }, toSandbox);
    scope.get(`${RUNS}/:runId/script`, { preHandler: guard(true) }, toSandbox);
    scope.post(
      `${RUNS}/:runId/cancel`,
      { bodyLimit: SANDBOX_BODY_LIMIT, preHandler: guard(true) },
      toSandbox,
    );
  });

  // API sessions (feature 013): their own per-client limit; the orchestrator keeps the per-user
  // session and request quotas (Constitution II.4).
  const SESSIONS = "/api/v1/projects/:projectId/api-sessions";
  const toSandboxApi = (request: FastifyRequest, reply: FastifyReply) =>
    proxy(request, reply, options.sandboxApi, "sandbox", options.sandboxUrl, sandboxRules);
  await app.register(async (scope) => {
    traced(scope);
    await scope.register(rateLimit, {
      max: options.sandboxApiRateLimitPerMinute,
      timeWindow: 60_000,
      errorResponseBuilder: (_request, context) => ({ statusCode: 429, ttl: context.ttl }),
    });
    const small = { bodyLimit: SANDBOX_BODY_LIMIT, preHandler: guard(true) };
    const large = { bodyLimit: SANDBOX_API_BODY_LIMIT, preHandler: guard(true) };
    scope.post(SESSIONS, small, toSandboxApi);
    scope.get(`${SESSIONS}/:sessionId`, small, toSandboxApi);
    scope.delete(`${SESSIONS}/:sessionId`, small, toSandboxApi);
    scope.get(`${SESSIONS}/:sessionId/openapi.json`, small, toSandboxApi);
    scope.get(`${SESSIONS}/:sessionId/rest/:table`, small, toSandboxApi);
    scope.post(`${SESSIONS}/:sessionId/rest/:table`, large, toSandboxApi);
    scope.get(`${SESSIONS}/:sessionId/rest/:table/:key`, small, toSandboxApi);
    scope.patch(`${SESSIONS}/:sessionId/rest/:table/:key`, large, toSandboxApi);
    scope.delete(`${SESSIONS}/:sessionId/rest/:table/:key`, small, toSandboxApi);
  });

  // SQL Worksheet sessions (feature 018): their own per-client limit; the orchestrator keeps the
  // per-user session and query quotas and the per-worker budget (Constitution II.4).
  const WORKSHEETS = "/api/v1/projects/:projectId/worksheet-sessions";
  await app.register(async (scope) => {
    traced(scope);
    await scope.register(rateLimit, {
      max: options.worksheetRateLimitPerMinute,
      timeWindow: 60_000,
      errorResponseBuilder: (_request, context) => ({ statusCode: 429, ttl: context.ttl }),
    });
    const small = { bodyLimit: SANDBOX_BODY_LIMIT, preHandler: guard(true) };
    const query = { bodyLimit: WORKSHEET_QUERY_BODY_LIMIT, preHandler: guard(true) };
    scope.post(WORKSHEETS, small, toSandboxApi);
    scope.get(`${WORKSHEETS}/:sessionId`, small, toSandboxApi);
    scope.delete(`${WORKSHEETS}/:sessionId`, small, toSandboxApi);
    scope.post(`${WORKSHEETS}/:sessionId/queries`, query, toSandboxApi);
    scope.delete(`${WORKSHEETS}/:sessionId/queries/:queryId`, small, toSandboxApi);
  });
}
