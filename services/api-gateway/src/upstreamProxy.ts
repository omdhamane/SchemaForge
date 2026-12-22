/**
 * Forwards a request to a feature 004 upstream (identity-service or project-service) unchanged
 * (research R8, contracts/api.md §2, Constitution II.4).
 *
 * Only an allow-list of request headers is passed on, so anything a client sends in the
 * gateway's own headers (`X-SF-Service-Token`, `X-SF-Client-Address`) is dropped; the gateway sets
 * them itself. Every upstream status is passed back with its body, except a 401
 * `SERVICE_UNAUTHORIZED` (the upstream restarted and wrote a new credential): the gateway re-reads
 * the credential file and retries once, then reports `unavailable`.
 */
import type { ServiceIdentity } from "./identity.js";

export const SERVICE_TOKEN_HEADER = "x-sf-service-token";
export const CLIENT_ADDRESS_HEADER = "x-sf-client-address";

export type UpstreamResult =
  | { kind: "response"; status: number; headers: Record<string, string | string[]>; body: Buffer }
  | { kind: "unavailable" }
  | { kind: "timeout" };

export interface UpstreamRequest {
  method: string;
  /** The original path and query, byte for byte. */
  url: string;
  body?: Buffer;
  /** Request headers to pass on (already filtered by the route). */
  headers: Record<string, string>;
}

export interface Upstream {
  forward(request: UpstreamRequest): Promise<UpstreamResult>;
}

/** Response headers passed back to the client (Set-Cookie only when `passCookies`). */
const RESPONSE_HEADERS = [
  "content-type",
  "retry-after",
  "cache-control",
  // Feature 013: the OpenAPI download's file name, and the runner's time.
  "content-disposition",
  "server-timing",
];

async function isServiceRefusal(response: Response): Promise<boolean> {
  if (response.status !== 401) return false;
  try {
    const body = (await response.clone().json()) as { code?: unknown };
    return body.code === "SERVICE_UNAUTHORIZED";
  } catch {
    return false;
  }
}

export function createUpstream(
  baseUrl: string | undefined,
  credential: ServiceIdentity,
  timeoutMs: number,
  passCookies: boolean,
): Upstream {
  const call = (request: UpstreamRequest, token: string, signal: AbortSignal) =>
    fetch(new URL(request.url, baseUrl), {
      method: request.method,
      signal,
      redirect: "manual",
      headers: { ...request.headers, [SERVICE_TOKEN_HEADER]: token },
      ...(request.body !== undefined && request.body.length > 0 ? { body: request.body } : {}),
    });

  return {
    async forward(request) {
      if (!baseUrl) return { kind: "unavailable" };
      // One time budget for the whole exchange, including a retry after a credential refusal.
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        let response = await call(request, await credential.token(), signal);
        if (await isServiceRefusal(response)) {
          await response.arrayBuffer();
          response = await call(request, await credential.refresh(), signal);
          if (await isServiceRefusal(response)) {
            await response.arrayBuffer();
            return { kind: "unavailable" };
          }
        }
        const headers: Record<string, string | string[]> = {};
        for (const name of RESPONSE_HEADERS) {
          const value = response.headers.get(name);
          if (value !== null) headers[name] = value;
        }
        if (passCookies) {
          const cookies = response.headers.getSetCookie();
          if (cookies.length > 0) headers["set-cookie"] = cookies;
        }
        return {
          kind: "response",
          status: response.status,
          headers,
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
