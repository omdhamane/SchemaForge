/**
 * The API gateway (feature 003, FR-040 – FR-045). Routing, request size limit, correlation IDs
 * and the service credential towards the schema engine; no business logic (Constitution II.4).
 */
import type { Writable } from "node:stream";
import Fastify, { type FastifyInstance } from "fastify";
import { stdTimeFunctions } from "pino";
import { correlationIdFrom } from "./correlation.js";
import { createEngineProxy } from "./engineProxy.js";
import { sendError } from "./errors.js";
import { registerHealth, SERVICE } from "./health.js";
import { ServiceIdentity } from "./identity.js";

/** The editor's file limit (MAX_FILE_BYTES); larger bodies are refused before reading on. */
export const MAX_BODY_BYTES = 10 * 1024 * 1024;

export interface GatewayOptions {
  engineUrl: string;
  identityFile: string;
  logLevel?: string;
  /** Destination for JSON log lines (tests); stdout by default. */
  logStream?: Writable;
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

  const identity = new ServiceIdentity(options.identityFile);
  const proxy = createEngineProxy(options.engineUrl, identity);

  for (const path of API_ROUTES) {
    app.post(path, async (request, reply) => {
      const result = await proxy.forward(path, request.body as Buffer, request.id);
      if (result.kind === "unavailable") {
        return sendError(request, reply, 503, "ENGINE_UNAVAILABLE");
      }
      return reply.code(result.status).type(result.contentType).send(result.body);
    });
  }

  registerHealth(app, options.engineUrl, identity);
  return app;
}
