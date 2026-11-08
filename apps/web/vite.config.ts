import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { apiProxy } from "./dev/apiProxy";
import { contentSecurityPolicy, securityHeaders } from "./security/policy";

/*
 * Strict Content-Security-Policy and security headers (research R1/R8, Constitution IV.8). No
 * `unsafe-eval`: the file validator is precompiled (Ajv standalone) and elkjs runs in a worker
 * without `eval`. The values live in one place, apps/web/security/policy.json (feature 002,
 * FR-006); the build's meta tag, the preview server and the web container all derive from it.
 */
const CSP_MARKER = "<!-- SCHEMAFORGE_CSP -->";

/**
 * Injects the CSP meta tag into production builds only. The Vite dev server injects `<style>`
 * tags for HMR, which `style-src 'self'` would block, so dev runs without the policy and the
 * policy is verified against `vite preview` by tests/e2e/csp.spec.ts (T012).
 */
function cspMetaTag(): Plugin {
  return {
    name: "schemaforge-csp",
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        const isBuild = ctx.server === undefined;
        const tag = isBuild
          ? `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy("meta")}" />`
          : "";
        return html.replace(CSP_MARKER, tag);
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cspMetaTag()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // T098b, ADR-0002: Radix overlays import react-remove-scroll, whose injected <style> tags
      // violate `style-src 'self'`. The app never scrolls, so a no-scroll-lock stand-in is used.
      "react-remove-scroll": fileURLToPath(
        new URL("./src/vendor/removeScroll.tsx", import.meta.url),
      ),
    },
  },
  worker: {
    format: "es",
  },
  // A CSP <meta> tag does not apply to Web Workers; workers get their policy from the HTTP
  // header of the worker script. `vite preview` sends the full header set, like the web container
  // (infra/compose), so e2e tests run the elk worker under the real policy (FR-007).
  // Same-origin `/api` → API gateway (feature 003, dev/apiProxy.ts); the CSP is unchanged.
  server: {
    proxy: apiProxy(process.env),
  },
  preview: {
    headers: securityHeaders(),
    proxy: apiProxy(process.env),
  },
  build: {
    target: "es2022",
    sourcemap: true,
  },
});
