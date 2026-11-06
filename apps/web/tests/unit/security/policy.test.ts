/**
 * T007 — the security policy source (feature 002, FR-006, FR-007;
 * specs/002-local-compose-stack/contracts/security-policy-source.md).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../../support/paths";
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

/** The body of the first `<header> {` block in a Caddyfile, found by brace matching. */
function blockBody(text: string, header: string): string {
  const start = text.indexOf(`${header} {`);
  if (start === -1) throw new Error(`No "${header} {" block`);
  let depth = 0;
  for (let i = text.indexOf("{", start); i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(text.indexOf("{", start) + 1, i);
  }
  throw new Error(`Unclosed "${header}" block`);
}

/** Lines at the top level of a block body (not inside nested blocks). */
function topLevelLines(body: string): string[] {
  let depth = 0;
  const lines: string[] = [];
  for (const line of body.split("\n")) {
    if (depth === 0) lines.push(line.trim());
    depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
  }
  return lines;
}

/** T024 — the web container's Caddyfile imports the generated snippet where it must. */
function caddyfileImportsSnippet(caddyfile: string): string[] {
  const problems: string[] = [];
  if (!/^import security-headers\.caddy$/m.test(caddyfile)) {
    problems.push("the generated snippet file is not imported");
  }
  const site = blockBody(caddyfile, ":8080");
  if (!topLevelLines(site).includes("import security_headers")) {
    problems.push("the :8080 site block does not import security_headers");
  }
  if (!topLevelLines(blockBody(site, "handle_errors")).includes("import security_headers")) {
    problems.push("handle_errors does not import security_headers");
  }
  return problems;
}

describe("apps/web/deploy/Caddyfile", () => {
  // Normalize CRLF from Windows checkouts so line anchors work.
  const caddyfile = readFileSync(resolve(REPO_ROOT, "apps/web/deploy/Caddyfile"), "utf8").replace(
    /\r\n/g,
    "\n",
  );

  it("imports the generated snippet in the site block and in handle_errors (T024)", () => {
    expect(caddyfileImportsSnippet(caddyfile)).toEqual([]);
  });

  it("would catch a removed import (negative check)", () => {
    const withoutSite = caddyfile.replace(/^(\t)import security_headers$/m, "$1# removed");
    expect(caddyfileImportsSnippet(withoutSite)).toContain(
      "the :8080 site block does not import security_headers",
    );
    const lines = caddyfile.split("\n");
    const last = lines.map((l) => l.trim()).lastIndexOf("import security_headers");
    lines[last] = "# removed";
    expect(caddyfileImportsSnippet(lines.join("\n"))).toContain(
      "handle_errors does not import security_headers",
    );
  });

  it("sets no security header by hand (they come only from the snippet)", () => {
    for (const name of Object.keys(securityHeaders())) {
      expect(caddyfile).not.toMatch(new RegExp(`^\\s*header\\s+${name}\\b`, "m"));
    }
  });
});
