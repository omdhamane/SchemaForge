/**
 * Forwards a request body to the schema engine unchanged (FR-042, Constitution II.4).
 *
 * The gateway never parses, validates or rewrites the model: it adds the service credential and
 * the correlation ID, and returns the engine's 200, 413 and 422 answers byte for byte. Any other
 * outcome means the engine can't serve the request right now: no answer within the timeout is
 * `timeout`, everything else (refused connection, 5xx, a credential still rejected after
 * re-reading it) is `unavailable` (FR-043).
 */
import type { ServiceIdentity } from "./identity.js";

/**
 * Engine statuses passed to the client unchanged; everything else is "unavailable". 504 is the
 * engine's own `IMPORT_TIMEOUT` (feature 007: the 3-second parse limit).
 */
const PASS_THROUGH = new Set([200, 413, 422, 504]);

export type ProxyResult =
  | { kind: "response"; status: number; contentType: string; body: Buffer }
  | { kind: "unavailable" }
  | { kind: "timeout" };

export interface EngineProxy {
  /** `extraHeaders`: trace context for the engine call (W3C traceparent). */
  forward(
    path: string,
    body: Buffer,
    correlationId: string,
    extraHeaders?: Record<string, string>,
    /** The request's content type, forwarded as is (feature 007 sends `text/plain`). */
    contentType?: string,
  ): Promise<ProxyResult>;
}

export function createEngineProxy(
  engineUrl: string,
  identity: ServiceIdentity,
  timeoutMs: number,
): EngineProxy {
  const call = async (
    path: string,
    body: Buffer,
    correlationId: string,
    token: string,
    signal: AbortSignal,
    extraHeaders: Record<string, string>,
    contentType: string,
  ) =>
    fetch(new URL(path, engineUrl), {
      method: "POST",
      body,
      signal,
      headers: {
        ...extraHeaders,
        "content-type": contentType,
        authorization: `Bearer ${token}`,
        "x-request-id": correlationId,
      },
    });

  return {
    async forward(path, body, correlationId, extraHeaders = {}, contentType = "application/json") {
      // One time budget for the whole exchange, including a retry after a 401.
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        let response = await call(
          path,
          body,
          correlationId,
          await identity.token(),
          signal,
          extraHeaders,
          contentType,
        );
        if (response.status === 401) {
          // The engine restarted and wrote a new credential: read it once and retry once.
          await response.arrayBuffer();
          response = await call(
            path,
            body,
            correlationId,
            await identity.refresh(),
            signal,
            extraHeaders,
            contentType,
          );
        }
        if (!PASS_THROUGH.has(response.status)) {
          await response.arrayBuffer();
          return { kind: "unavailable" };
        }
        return {
          kind: "response",
          status: response.status,
          contentType: response.headers.get("content-type") ?? "application/json",
          body: Buffer.from(await response.arrayBuffer()),
        };
      } catch {
        if (signal.aborted) return { kind: "timeout" };
        // Connection refused, DNS failure or a missing credential file.
        return { kind: "unavailable" };
      }
    },
  };
}
