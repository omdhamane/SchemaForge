/**
 * The API gateway (feature 003, FR-040 – FR-045). Routing, request size limit, correlation IDs
 * and the service credential towards the schema engine; no business logic (Constitution II.4).
 */
import type { Writable } from "node:stream";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { stdTimeFunctions } from "pino";
import { correlationIdFrom } from "./correlation.js";
import { createEngineProxy } from "./engineProxy.js";
import { sendError } from "./errors.js";
import { registerHealth, SERVICE } from "./health.js";
import { ServiceIdentity } from "./identity.js";
import { createTelemetry, type ServerSpan, type Telemetry } from "./telemetry.js";

/** The editor's file limit (MAX_FILE_BYTES); larger bodies are refused before reading on. */
export const MAX_BODY_BYTES = 10 * 1024 * 1024;

export const DEFAULT_ENGINE_TIMEOUT_MS = 5000;
export const DEFAULT_RATE_LIMIT_PER_MINUTE = 60;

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
}

const API_ROUTES = ["/api/v1/validate", "/api/v1/generate-sql"] as const;

export function buildServer(options: GatewayOptions): FastifyInstance {
  const app = Fastify({
    bodyLimit: MAX_BODY_BYTES,
    genReqId: (request) => correlationIdFrom(request.headers["x-request-id"]),
    requestIdLogLabel: "correlationId",
    // Fastify's default request logs include the query string and client details; the gateway
    // writes one line of its own per request instead (onResponse below).
    disableRequestLogging: true,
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
      },
      "request",
    );
  });

  app.setErrorHandler((error: { code?: string; statusCode?: number }, request, reply) => {
    if (error.statusCode === 429) {
      return sendError(request, reply, 429, "RATE_LIMITED");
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
  });

  registerHealth(app, options.engineUrl, identity);
  return app;
}
