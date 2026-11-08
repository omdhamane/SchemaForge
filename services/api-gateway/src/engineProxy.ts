/**
 * Forwards a request body to the schema engine unchanged (FR-042, Constitution II.4).
 *
 * The gateway never parses, validates or rewrites the model: it adds the service credential and
 * the correlation ID, and returns the engine's 200, 413 and 422 answers byte for byte. Any other
 * outcome means the engine can't serve the request right now (refined in US3: timeouts, rate
 * limits).
 */
import type { ServiceIdentity } from "./identity.js";

/** Engine statuses passed to the client unchanged; everything else is "unavailable". */
const PASS_THROUGH = new Set([200, 413, 422]);

export type ProxyResult =
  { kind: "response"; status: number; contentType: string; body: Buffer } | { kind: "unavailable" };

export interface EngineProxy {
  forward(path: string, body: Buffer, correlationId: string): Promise<ProxyResult>;
}

export function createEngineProxy(engineUrl: string, identity: ServiceIdentity): EngineProxy {
  const call = async (path: string, body: Buffer, correlationId: string, token: string) =>
    fetch(new URL(path, engineUrl), {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "x-request-id": correlationId,
      },
    });

  return {
    async forward(path, body, correlationId) {
      try {
        let response = await call(path, body, correlationId, await identity.token());
        if (response.status === 401) {
          // The engine restarted and wrote a new credential: read it once and retry once.
          await response.arrayBuffer();
          response = await call(path, body, correlationId, await identity.refresh());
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
        // Connection refused, DNS failure or a missing credential file.
        return { kind: "unavailable" };
      }
    },
  };
}
