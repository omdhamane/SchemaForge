/**
 * Typed client for the schema engine API (feature 003, FR-007; Constitution III.4).
 *
 * Request and response types come only from the generated file, which `pnpm contracts:check`
 * keeps in step with packages/contracts/openapi/schema-engine.v1.yaml. Requests go to relative
 * URLs (`/api/v1/...`) on the editor's own origin: the web container (Caddy) and Vite's dev and
 * preview servers proxy `/api` to the gateway, so the CSP keeps `connect-src 'self'` (FR-006).
 */
import createClient, { type Client } from "openapi-fetch";
import type { paths } from "./generated/schema-engine";

export type SchemaEngineClient = Client<paths>;

/**
 * Creates a client bound to the page's own origin. The origin is spelled out (rather than an
 * empty base URL) because `new Request()` only resolves relative URLs in browsers, not in
 * Node-based test environments. `fetchImpl` is for tests.
 */
export function createSchemaEngineClient(fetchImpl?: typeof fetch): SchemaEngineClient {
  return createClient<paths>({
    baseUrl: window.location.origin,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}
