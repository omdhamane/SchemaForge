/**
 * T007 — the security policy source (feature 002, FR-006, FR-007;
 * specs/002-local-compose-stack/contracts/security-policy-source.md).
 */
import { describe, expect, it } from "vitest";
import policy from "../../../security/policy.json" with { type: "json" };
import {
  contentSecurityPolicy,
  renderCaddySnippet,
  securityHeaders,
} from "../../../security/policy";

/** The policy feature 001 shipped (vite.config.ts before feature 002). */
const FEATURE_001_POLICY = [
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

const FR_007_HEADERS = [
  "X-Content-Type-Options",
  "Referrer-Policy",
  "X-Frame-Options",
  "Cross-Origin-Opener-Policy",
  "Permissions-Policy",
];

describe("contentSecurityPolicy", () => {
  it("serializes directives in file order; the header form is feature 001's policy plus frame-ancestors", () => {
    expect(contentSecurityPolicy("header")).toBe(`${FEATURE_001_POLICY}; frame-ancestors 'none'`);
  });

  it("meta form omits header-only directives, which browsers ignore in a <meta> tag", () => {
    expect(contentSecurityPolicy("meta")).toBe(FEATURE_001_POLICY);
    for (const directive of policy.headerOnlyDirectives) {
      expect(contentSecurityPolicy("meta")).not.toContain(directive);
    }
  });

  it("never allows unsafe-inline or unsafe-eval (Constitution IV.8)", () => {
    for (const form of ["meta", "header"] as const) {
      expect(contentSecurityPolicy(form)).not.toMatch(/'unsafe-(inline|eval)'/);
    }
  });
});

describe("policy.json rules", () => {
  it("every header-only directive is a key of contentSecurityPolicy", () => {
    const keys = Object.keys(policy.contentSecurityPolicy);
    for (const directive of policy.headerOnlyDirectives) expect(keys).toContain(directive);
  });

  it("headers include the five FR-007 headers and never the derived CSP or Server", () => {
    const names = Object.keys(policy.headers);
    for (const name of FR_007_HEADERS) expect(names).toContain(name);
    expect(names).not.toContain("Content-Security-Policy");
    expect(names.map((n) => n.toLowerCase())).not.toContain("server");
  });
});

describe("securityHeaders", () => {
  it("is the header-form CSP plus every header from the source", () => {
    expect(securityHeaders()).toEqual({
      "Content-Security-Policy": contentSecurityPolicy("header"),
      ...policy.headers,
    });
  });
});

describe("renderCaddySnippet", () => {
  const snippet = renderCaddySnippet();

  it("defines a (security_headers) snippet that removes Server and defers, so errors get the headers too", () => {
    expect(snippet).toMatch(/^\(security_headers\) \{$/m);
    expect(snippet).toMatch(/^\s+-Server$/m);
    expect(snippet).toMatch(/^\s+defer$/m);
  });

  it("sets exactly one line per header, with the value quoted verbatim", () => {
    const headers = securityHeaders();
    for (const [name, value] of Object.entries(headers)) {
      const lines = snippet.split("\n").filter((line) => line.trim().startsWith(`${name} `));
      expect(lines).toEqual([`\t\t${name} "${value}"`]);
    }
    const setLines = snippet.split("\n").filter((line) => /^\t\t[A-Z][A-Za-z-]+ "/.test(line));
    expect(setLines).toHaveLength(Object.keys(headers).length);
  });

  it("rejects values that would break out of the quoted Caddyfile token", () => {
    expect(snippet).not.toMatch(/"[^"\n]*"[^"\n]*"/);
  });
});
