import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Strict Content-Security-Policy (research R1/R8, Constitution IV.8). No `unsafe-eval`:
 * the file validator is precompiled (Ajv standalone) and elkjs runs in a worker without `eval`.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "worker-src 'self' blob:",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

const CSP_MARKER = "<!-- SCHEMAFORGE_CSP -->";

/**
 * Injects the CSP meta tag into production builds only. The Vite dev server injects `<style>`
 * tags for HMR, which `style-src 'self'` would block, so dev runs without the policy and the
 * policy is verified against `vite preview` by tests/e2e/csp.spec.ts (T012).
 */
function contentSecurityPolicy(): Plugin {
  return {
    name: "schemaforge-csp",
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        const isBuild = ctx.server === undefined;
        const tag = isBuild
          ? `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`
          : "";
        return html.replace(CSP_MARKER, tag);
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), contentSecurityPolicy()],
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
  // header of the worker script. Production hosting MUST send this header too. `vite preview`
  // sends it so e2e tests (tests/e2e/csp.spec.ts) run the elk worker under the real policy.
  preview: {
    headers: {
      "Content-Security-Policy": CONTENT_SECURITY_POLICY,
    },
  },
  build: {
    target: "es2022",
    sourcemap: true,
  },
});
