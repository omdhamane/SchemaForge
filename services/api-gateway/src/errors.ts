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
  | "METHOD_NOT_ALLOWED"
  // Feature 004 (contracts/api.md §1, §5).
  | "REQUEST_TOO_LARGE"
  | "NOT_SIGNED_IN"
  | "TOKEN_EXPIRED"
  | "ORIGIN_REFUSED"
  | "SERVICE_UNAVAILABLE"
  | "UPSTREAM_TIMEOUT"
  // Feature 012: an import `dialect` outside the allowlist (the engine's code for a refused script).
  | "SQL_REFUSED";

const MESSAGES: Record<ErrorCode, string> = {
  DOCUMENT_TOO_LARGE: "The file is larger than 10 MB.",
  UNSUPPORTED_MEDIA_TYPE: "Send the model as application/json.",
  RATE_LIMITED: "Too many requests. Try again shortly.",
  ENGINE_UNAVAILABLE: "SQL export is temporarily unavailable.",
  ENGINE_TIMEOUT: "SQL export is temporarily unavailable.",
  INTERNAL_ERROR: "Something went wrong. Try again later.",
  NOT_FOUND: "Not found.",
  METHOD_NOT_ALLOWED: "Method not allowed.",
  REQUEST_TOO_LARGE: "The request is too large.",
  NOT_SIGNED_IN: "Sign in to continue.",
  TOKEN_EXPIRED: "Your sign-in has expired.",
  ORIGIN_REFUSED: "Requests from other sites are not accepted.",
  SERVICE_UNAVAILABLE: "The service is temporarily unavailable. Try again shortly.",
  UPSTREAM_TIMEOUT: "The service is temporarily unavailable. Try again shortly.",
  SQL_REFUSED: "The script can't be read.",
};

export interface ErrorEnvelope {
  code: ErrorCode;
  message: string;
  correlationId: string;
}

export function envelope(code: ErrorCode, correlationId: string, message?: string): ErrorEnvelope {
  return { code, message: message ?? MESSAGES[code], correlationId };
}

/** `message` overrides the code's default text (for a limit specific to one route). */
export function sendError(
  request: FastifyRequest,
  reply: FastifyReply,
  status: number,
  code: ErrorCode,
  message?: string,
): FastifyReply {
  return reply
    .code(status)
    .type("application/json")
    .send(envelope(code, request.id, message));
}
