/**
 * Feature 003 reaches the API gateway through a same-origin `/api` proxy, so the security policy
 * must stay exactly as strict as before (FR-006; contracts/editor-sql-export.md).
 */
import { describe, expect, it } from "vitest";
import policy from "../../../security/policy.json";
import { apiProxy, DEFAULT_GATEWAY_PORT } from "../../../dev/apiProxy";

describe("security policy after adding the API proxy", () => {
  it("still allows connections to the page's own origin only", () => {
    expect(policy.contentSecurityPolicy["connect-src"]).toEqual(["'self'"]);
  });

  it("allows no unsafe-inline or unsafe-eval anywhere", () => {
    const all = Object.values(policy.contentSecurityPolicy).flat();
    expect(all).not.toContain("'unsafe-inline'");
    expect(all).not.toContain("'unsafe-eval'");
  });
});

describe("dev and preview proxy for /api", () => {
  it("forwards /api to the gateway on 127.0.0.1, default port 8081", () => {
    expect(DEFAULT_GATEWAY_PORT).toBe(8081);
    expect(apiProxy({})).toEqual({
      "/api": { target: "http://127.0.0.1:8081", changeOrigin: false },
    });
  });

  it("follows SF_GATEWAY_PORT", () => {
    expect(apiProxy({ SF_GATEWAY_PORT: "9001" })["/api"]?.target).toBe("http://127.0.0.1:9001");
  });

  it("ignores a port that is not a number", () => {
    expect(apiProxy({ SF_GATEWAY_PORT: "evil.example:80" })["/api"]?.target).toBe(
      "http://127.0.0.1:8081",
    );
  });
});
