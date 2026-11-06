/**
 * Security policy: the single source of truth for the editor's Content-Security-Policy and HTTP
 * security headers (feature 002, FR-006, FR-007; specs/002-local-compose-stack/contracts/
 * security-policy-source.md). The production build's <meta> tag, the preview server and the web
 * container all derive their values from policy.json through this module.
 *
 * Runs under Vite, Vitest and plain Node 24 (type stripping, used by the image build), so it uses
 * only erasable TypeScript syntax.
 */
import policy from "./policy.json" with { type: "json" };

export type PolicyForm = "meta" | "header";

interface PolicySource {
  contentSecurityPolicy: Record<string, string[]>;
  headerOnlyDirectives: string[];
  headers: Record<string, string>;
}

const source: PolicySource = policy;

/**
 * The serialized Content-Security-Policy: `name value value` per directive, in file order, joined
 * with "; ". The "meta" form leaves out header-only directives (e.g. frame-ancestors), which
 * browsers ignore in a <meta> tag and warn about.
 */
export function contentSecurityPolicy(form: PolicyForm): string {
  return Object.entries(source.contentSecurityPolicy)
    .filter(([directive]) => form === "header" || !source.headerOnlyDirectives.includes(directive))
    .map(([directive, values]) => [directive, ...values].join(" "))
    .join("; ");
}

/** Every header sent over HTTP: the header-form CSP plus the other security headers. */
export function securityHeaders(): Record<string, string> {
  return { "Content-Security-Policy": contentSecurityPolicy("header"), ...source.headers };
}

/**
 * The Caddyfile snippet the web container imports (`import security_headers`). It removes the
 * Server header (FR-010) and sets every security header. `defer` applies the changes when the
 * response is written, so they also reach error responses.
 */
export function renderCaddySnippet(): string {
  const lines = Object.entries(securityHeaders()).map(([name, value]) => {
    if (/["\r\n]/.test(value)) {
      throw new Error(`Header ${name} has a value that cannot be quoted in a Caddyfile: ${value}`);
    }
    return `\t\t${name} "${value}"`;
  });
  return [
    "# GENERATED from apps/web/security/policy.json by render-caddy-snippet.ts. Do not edit.",
    "(security_headers) {",
    "\theader {",
    "\t\t-Server",
    ...lines,
    "\t\tdefer",
    "\t}",
    "}",
    "",
  ].join("\n");
}
