/**
 * The API gateway (feature 003, FR-040 – FR-045). Routing, request size limit, correlation IDs
 * and the service credential towards the schema engine; no business logic (Constitution II.4).
 */
import type { Writable } from "node:stream";
import rateLimit from "@fastify/rate-limit";
import Fastify, { LogController, type FastifyInstance } from "fastify";
import { stdTimeFunctions } from "pino";
import { correlationIdFrom } from "./correlation.js";
import { createEngineProxy } from "./engineProxy.js";
import { sendError } from "./errors.js";
import { registerHealth, SERVICE } from "./health.js";
import { ServiceIdentity } from "./identity.js";
import { registerMvp2Routes } from "./routes.js";
import { createTelemetry, type ServerSpan, type Telemetry } from "./telemetry.js";
import { createUpstream } from "./upstreamProxy.js";
import { DEFAULT_JWKS_RELOAD_MS, createUserAuth } from "./userAuth.js";

/** The editor's file limit (MAX_FILE_BYTES); larger bodies are refused before reading on. */
export const MAX_BODY_BYTES = 10 * 1024 * 1024;

export const DEFAULT_ENGINE_TIMEOUT_MS = 5000;
export const DEFAULT_RATE_LIMIT_PER_MINUTE = 60;
export const DEFAULT_AUTH_RATE_LIMIT_PER_MINUTE = 30;
export const DEFAULT_PROJECT_RATE_LIMIT_PER_MINUTE = 600;
/** Feature 005 (research R15): sandbox run requests per minute per client. */
export const DEFAULT_SANDBOX_RATE_LIMIT_PER_MINUTE = 30;
/** Feature 013: API-session requests per minute per client (the orchestrator's per-user quota is 120). */
export const DEFAULT_SANDBOX_API_RATE_LIMIT_PER_MINUTE = 240;
/** Feature 013: a session start waits for the sandbox database (script deadline 30 s plus setup). */
export const DEFAULT_SANDBOX_API_TIMEOUT_MS = 60_000;
/** Feature 018: SQL Worksheet requests per client per minute (queries, starts, cancels, ends). */
export const DEFAULT_WORKSHEET_RATE_LIMIT_PER_MINUTE = 120;

declare module "fastify" {
  interface FastifyRequest {
    serverSpan?: ServerSpan;
  }
  interface FastifyInstance {
    /** Effective settings, for tests and logs. */
    engineTimeoutMs: number;
    rateLimitPerMinute: number;
  }
}

export interface GatewayOptions {
  engineUrl: string;
  identityFile: string;
  /** Give up on one engine call after this long (FR-043). */
  engineTimeoutMs?: number;
  /** Requests per minute per client address, both API endpoints together (FR-043). */
  rateLimitPerMinute?: number;
  logLevel?: string;
  /** Destination for JSON log lines (tests); stdout by default. */
  logStream?: Writable;
  /** Traces and metrics; from the environment by default (OTEL_EXPORTER_OTLP_ENDPOINT). */
  telemetry?: Telemetry;
  // Feature 004 (research R8, R9). A missing URL makes its routes answer 503.
  identityUrl?: string;
  projectUrl?: string;
  /** Per-start credentials written by identity-service and project-service (ADR-0011). */
  identityTokenFile?: string;
  projectTokenFile?: string;
  /** identity-service's public signing key (research R4). */
  jwksFile?: string;
  /** Minimum time between JWKS file reloads on an unknown key; 5 s. */
  jwksReloadMs?: number;
  authRateLimitPerMinute?: number;
  projectRateLimitPerMinute?: number;
  upstreamTimeoutMs?: number;
  // Feature 005 (research R15; ADR-0014). A missing URL makes the sandbox routes answer 503.
  sandboxUrl?: string;
  /** The gateway's per-start credential written by the sandbox orchestrator. */
  sandboxTokenFile?: string;
  sandboxRateLimitPerMinute?: number;
  sandboxApiRateLimitPerMinute?: number;
  sandboxApiTimeoutMs?: number;
  worksheetRateLimitPerMinute?: number;
}

const API_ROUTES = ["/api/v1/validate", "/api/v1/generate-sql"] as const;
/** Feature 007: the SQL import takes the script as raw `text/plain`, at most 1 MiB (FR-050, FR-054). */
export const IMPORT_SQL_ROUTE = "/api/v1/import-sql";
export const MAX_SQL_BYTES = 1024 * 1024;
/** Feature 012: the `dialect` values the import accepts (anything else: 422 without the engine). */
export const SQL_DIALECTS: ReadonlySet<string> = new Set(["auto", "postgresql", "sqlserver"]);

export function buildServer(options: GatewayOptions): FastifyInstance {
  const app = Fastify({
    // Caddy (the web container) is the one proxy in front: the client address comes from its
    // X-Forwarded-For (research R7).
    trustProxy: (_address: string, hop: number) => hop === 0,
    bodyLimit: MAX_BODY_BYTES,
    genReqId: (request) => correlationIdFrom(request.headers["x-request-id"]),
    // Fastify's default request logs include the query string and client details; the gateway
    // writes one line of its own per request instead (onResponse below). The request ID is logged
    // as `correlationId`. (`logController` replaces the deprecated `requestIdLogLabel` and
    // `disableRequestLogging` options, removed in Fastify 6; same behaviour.)
    logController: new LogController({
      requestIdLogLabel: "correlationId",
      disableRequestLogging: true,
    }),
    logger: {
      level: options.logLevel ?? "info",
      base: { service: SERVICE },
      timestamp: stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      ...(options.logStream ? { stream: options.logStream } : {}),
    },
  });

  // Keep the body as raw bytes; the gateway never parses the model.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, body, done) =>
    done(null, body),
  );

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  app.addHook("onResponse", async (request, reply) => {
    const length = Number(request.headers["content-length"]);
    request.log.info(
      {
        method: request.method,
        path: request.url.split("?")[0],
        status: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime * 10) / 10,
        bodyBytes: Number.isFinite(length) ? length : null,
        upstream: request.upstream ?? (request.url.startsWith("/api/v1/") ? "engine" : null),
      },
      "request",
    );
  });

  app.setErrorHandler((error: { code?: string; statusCode?: number }, request, reply) => {
    if (error.statusCode === 429) {
      return sendError(request, reply, 429, "RATE_LIMITED");
    }
    if (
      (error.code === "FST_ERR_CTP_BODY_TOO_LARGE" || error.statusCode === 413) &&
      request.url.split("?")[0] === IMPORT_SQL_ROUTE
    ) {
      return sendError(request, reply, 413, "REQUEST_TOO_LARGE", "The script is larger than 1 MB.");
    }
    if (
      (error.code === "FST_ERR_CTP_BODY_TOO_LARGE" || error.statusCode === 413) &&
      (request.url.startsWith("/api/v1/auth/") ||
        /\/(sandbox-runs|api-sessions|worksheet-sessions)(\/|$|\?)/.test(request.url))
    ) {
      // Small JSON requests (identity, feature 005 sandbox runs): not a model document.
      return sendError(request, reply, 413, "REQUEST_TOO_LARGE");
    }
    if (error.code === "FST_ERR_CTP_BODY_TOO_LARGE" || error.statusCode === 413) {
      return sendError(request, reply, 413, "DOCUMENT_TOO_LARGE");
    }
    if (error.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE" || error.statusCode === 415) {
      return sendError(request, reply, 415, "UNSUPPORTED_MEDIA_TYPE");
    }
    request.log.error({ errorCode: error.code }, "unexpected error");
    return sendError(request, reply, 500, "INTERNAL_ERROR");
  });

  app.setNotFoundHandler((request, reply) => sendError(request, reply, 404, "NOT_FOUND"));

  const engineTimeoutMs = options.engineTimeoutMs ?? DEFAULT_ENGINE_TIMEOUT_MS;
  const rateLimitPerMinute = options.rateLimitPerMinute ?? DEFAULT_RATE_LIMIT_PER_MINUTE;
  app.decorate("engineTimeoutMs", engineTimeoutMs);
  app.decorate("rateLimitPerMinute", rateLimitPerMinute);

  const identity = new ServiceIdentity(options.identityFile);
  const proxy = createEngineProxy(options.engineUrl, identity, engineTimeoutMs);

  const telemetry = options.telemetry ?? createTelemetry();
  app.addHook("onClose", async () => telemetry.shutdown());

  // The API routes live in their own scope so the rate limit and tracing don't apply to health
  // checks.
  void app.register(async (api) => {
    api.addHook("onRequest", async (request) => {
      request.serverSpan = telemetry.startServerSpan({
        method: request.method,
        path: request.url.split("?")[0] ?? request.url,
        route: request.routeOptions.url ?? "unknown",
        headers: request.headers,
        correlationId: request.id,
      });
    });
    api.addHook("onResponse", async (request, reply) => {
      request.serverSpan?.end(reply.statusCode);
    });
    await api.register(rateLimit, {
      max: rateLimitPerMinute,
      timeWindow: 60_000,
      // Thrown to the error handler, which answers with the envelope; Retry-After is set.
      errorResponseBuilder: (_request, context) => ({ statusCode: 429, ttl: context.ttl }),
    });
    for (const path of API_ROUTES) {
      api.post(path, async (request, reply) => {
        const call = request.serverSpan?.startEngineCall(path, options.engineUrl);
        const result = await proxy.forward(path, request.body as Buffer, request.id, call?.headers);
        call?.end(result.kind === "response" ? result.status : result.kind);
        if (result.kind === "timeout") return sendError(request, reply, 504, "ENGINE_TIMEOUT");
        if (result.kind === "unavailable") {
          return sendError(request, reply, 503, "ENGINE_UNAVAILABLE");
        }
        return reply.code(result.status).type(result.contentType).send(result.body);
      });
    }
    // Feature 007: its own scope, so only this route accepts `text/plain` (raw bytes, unparsed).
    await api.register(async (sqlScope) => {
      sqlScope.addContentTypeParser(
        "text/plain",
        { parseAs: "buffer", bodyLimit: MAX_SQL_BYTES },
        (_request, body, done) => done(null, body),
      );
      sqlScope.post(IMPORT_SQL_ROUTE, { bodyLimit: MAX_SQL_BYTES }, async (request, reply) => {
        // The JSON parser of the outer scope applies here too; the script must be text/plain.
        const type = (request.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
        if (type !== "text/plain") return sendError(request, reply, 415, "UNSUPPORTED_MEDIA_TYPE");
        // Feature 012: only an allowlisted dialect reaches the engine; nothing else of the query.
        const { dialect } = request.query as { dialect?: unknown };
        if (dialect !== undefined && !SQL_DIALECTS.has(dialect as string)) {
          return sendError(
            request,
            reply,
            422,
            "SQL_REFUSED",
            "The dialect must be auto, postgresql or sqlserver.",
          );
        }
        const call = request.serverSpan?.startEngineCall(IMPORT_SQL_ROUTE, options.engineUrl);
        const result = await proxy.forward(
          dialect === undefined
            ? IMPORT_SQL_ROUTE
            : `${IMPORT_SQL_ROUTE}?dialect=${dialect as string}`,
          request.body as Buffer,
          request.id,
          call?.headers,
          "text/plain; charset=utf-8",
        );
        call?.end(result.kind === "response" ? result.status : result.kind);
        if (result.kind === "timeout") return sendError(request, reply, 504, "ENGINE_TIMEOUT");
        if (result.kind === "unavailable") {
          return sendError(request, reply, 503, "ENGINE_UNAVAILABLE");
        }
        return reply.code(result.status).type(result.contentType).send(result.body);
      });
    });
  });

  void registerMvp2Routes(app, {
    identity: createUpstream(
      options.identityUrl,
      new ServiceIdentity(options.identityTokenFile ?? "/run/sf-identity-service/token"),
      options.upstreamTimeoutMs ?? DEFAULT_ENGINE_TIMEOUT_MS,
      true,
    ),
    projects: createUpstream(
      options.projectUrl,
      new ServiceIdentity(options.projectTokenFile ?? "/run/sf-project-service/token"),
      options.upstreamTimeoutMs ?? DEFAULT_ENGINE_TIMEOUT_MS,
      false,
    ),
    sandbox: createUpstream(
      options.sandboxUrl,
      new ServiceIdentity(options.sandboxTokenFile ?? "/run/sf-sandbox-orchestrator/token"),
      options.upstreamTimeoutMs ?? DEFAULT_ENGINE_TIMEOUT_MS,
      false,
    ),
    sandboxApi: createUpstream(
      options.sandboxUrl,
      new ServiceIdentity(options.sandboxTokenFile ?? "/run/sf-sandbox-orchestrator/token"),
      options.sandboxApiTimeoutMs ?? DEFAULT_SANDBOX_API_TIMEOUT_MS,
      false,
    ),
    sandboxApiRateLimitPerMinute:
      options.sandboxApiRateLimitPerMinute ?? DEFAULT_SANDBOX_API_RATE_LIMIT_PER_MINUTE,
    worksheetRateLimitPerMinute:
      options.worksheetRateLimitPerMinute ?? DEFAULT_WORKSHEET_RATE_LIMIT_PER_MINUTE,
    sandboxUrl: options.sandboxUrl,
    sandboxRateLimitPerMinute:
      options.sandboxRateLimitPerMinute ?? DEFAULT_SANDBOX_RATE_LIMIT_PER_MINUTE,
    userAuth: createUserAuth(options.jwksFile, options.jwksReloadMs ?? DEFAULT_JWKS_RELOAD_MS),
    authRateLimitPerMinute: options.authRateLimitPerMinute ?? DEFAULT_AUTH_RATE_LIMIT_PER_MINUTE,
    projectRateLimitPerMinute:
      options.projectRateLimitPerMinute ?? DEFAULT_PROJECT_RATE_LIMIT_PER_MINUTE,
    identityUrl: options.identityUrl,
    projectUrl: options.projectUrl,
    telemetry,
  });

  registerHealth(app, options.engineUrl, identity);
  return app;
}
