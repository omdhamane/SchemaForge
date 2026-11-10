/**
 * Authenticated fetch for the identity and projects APIs (feature 004, T013; FR-005, FR-041,
 * research R5, R12).
 *
 * Adds `Authorization: Bearer <access token>` (when signed in) and an `X-Request-ID`. After a
 * 401 `TOKEN_EXPIRED` or `NOT_SIGNED_IN` it asks the session to renew once and retries the same
 * request once; any other answer, including 401 `SESSION_EXPIRED`, is returned unchanged. The
 * token comes from the session store's memory only: this module never touches browser storage.
 */

export interface AuthedFetchOptions {
  /** The current access token, or null while signed out. */
  getToken: () => string | null;
  /** Renews the access token; resolves true when a new token is available. */
  renew: () => Promise<boolean>;
  /** For tests. */
  fetchImpl?: typeof fetch;
}

const RENEWABLE = new Set(["TOKEN_EXPIRED", "NOT_SIGNED_IN"]);

async function errorCode(response: Response): Promise<string | null> {
  try {
    const body = (await response.clone().json()) as { code?: unknown };
    return typeof body.code === "string" ? body.code : null;
  } catch {
    return null;
  }
}

function withHeaders(request: Request, token: string | null, correlationId: string): Request {
  const next = new Request(request);
  next.headers.set("x-request-id", correlationId);
  if (token) next.headers.set("authorization", `Bearer ${token}`);
  else next.headers.delete("authorization");
  return next;
}

export function createAuthedFetch(options: AuthedFetchOptions): typeof fetch {
  const send = options.fetchImpl ?? ((input, init) => fetch(input, init));
  return async (input, init) => {
    const original = new Request(input, init);
    const correlationId = crypto.randomUUID();
    // Kept unread for the retry: a request body can only be consumed once.
    const spare = original.clone();
    const first = await send(withHeaders(original, options.getToken(), correlationId));
    if (first.status !== 401 || !RENEWABLE.has((await errorCode(first)) ?? "")) return first;
    if (!(await options.renew())) return first;
    return send(withHeaders(spare, options.getToken(), correlationId));
  };
}
