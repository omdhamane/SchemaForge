/**
 * CSRF guard for the cookie and project endpoints (research R5, contracts/api.md §1): a request
 * whose `Origin` header names another site is refused. Browsers send `Origin` on cross-site
 * requests; same-origin `fetch` sends the app's own origin or none.
 */
import type { FastifyRequest } from "fastify";

export function originAllowed(request: FastifyRequest): boolean {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  const host = request.headers.host;
  if (!host) return false;
  return origin === `${request.protocol}://${host}`;
}
