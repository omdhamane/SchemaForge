/**
 * `/api` proxy for `vite` (dev) and `vite preview` (feature 003, research R3).
 *
 * The editor calls the API gateway at relative URLs (`/api/v1/...`) on its own origin, so the CSP
 * keeps `connect-src 'self'` (FR-006). In the Compose stack the web container's Caddy does this
 * forwarding; during development and in the preview-based e2e job Vite does. With no gateway
 * running, Vite answers 502 and the editor shows "SQL export is temporarily unavailable" (US3).
 */
export const DEFAULT_GATEWAY_PORT = 8081;

interface ProxyTarget {
  target: string;
  changeOrigin: boolean;
}

export function apiProxy(env: Record<string, string | undefined>): Record<string, ProxyTarget> {
  const configured = env.SF_GATEWAY_PORT;
  // Only a plain port number is accepted; anything else falls back to the documented default.
  const port = configured && /^[0-9]{1,5}$/.test(configured) ? configured : DEFAULT_GATEWAY_PORT;
  return { "/api": { target: `http://127.0.0.1:${port}`, changeOrigin: false } };
}
