/**
 * Error envelope `{ code, message, path?, correlationId }` (Constitution III.6, FR-041), as in
 * packages/contracts/openapi/schema-engine.v1.yaml.
 */
import type { FastifyReply, FastifyRequest } from "fastify";

export type ErrorCode =
  | "DOCUMENT_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "RATE_LIMITED"
  | "ENGINE_UNAVAILABLE"
  | "ENGINE_TIMEOUT"
  | "INTERNAL_ERROR"
  | "NOT_FOUND"
  | "METHOD_NOT_ALLOWED";

const MESSAGES: Record<ErrorCode, string> = {
  DOCUMENT_TOO_LARGE: "The file is larger than 10 MB.",
  UNSUPPORTED_MEDIA_TYPE: "Send the model as application/json.",
  RATE_LIMITED: "Too many requests. Try again shortly.",
  ENGINE_UNAVAILABLE: "SQL export is temporarily unavailable.",
  ENGINE_TIMEOUT: "SQL export is temporarily unavailable.",
  INTERNAL_ERROR: "Something went wrong. Try again later.",
  NOT_FOUND: "Not found.",
  METHOD_NOT_ALLOWED: "Method not allowed.",
};

export interface ErrorEnvelope {
  code: ErrorCode;
  message: string;
  correlationId: string;
}

export function envelope(code: ErrorCode, correlationId: string): ErrorEnvelope {
  return { code, message: MESSAGES[code], correlationId };
}

export function sendError(
  request: FastifyRequest,
  reply: FastifyReply,
  status: number,
  code: ErrorCode,
): FastifyReply {
  return reply.code(status).type("application/json").send(envelope(code, request.id));
}
