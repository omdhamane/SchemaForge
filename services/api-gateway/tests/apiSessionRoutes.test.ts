/**
 * Feature 013 T021 (FR-001, FR-010, FR-020, FR-021): the API-session routes. Routing, the Origin
 * and access-token checks, the per-client limit and the body limits only; sessions, quotas and
 * the runner live in the orchestrator and the worker (Constitution II.4).
 */
import { afterEach, describe, expect, it } from "vitest";
import { SANDBOX_TOKEN, accessToken, startHarness, type Harness } from "./support/mvp2.js";

let h: Harness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

const PROJECT = "0196f0a0-0000-7000-8000-0000000000aa";
const SESSION = "0196f0a0-0000-7000-8000-0000000000cc";
const BASE = `/api/v1/projects/${PROJECT}/api-sessions`;
const json = { "content-type": "application/json" };

async function signedIn(harness: Harness) {
  return { authorization: `Bearer ${await accessToken(harness.key)}` };
}

describe("API-session routes", () => {
  it.each([
    ["POST", BASE],
    ["GET", `${BASE}/${SESSION}`],
    ["DELETE", `${BASE}/${SESSION}`],
    ["GET", `${BASE}/${SESSION}/openapi.json`],
    ["GET", `${BASE}/${SESSION}/rest/customer?name.like=A%25&sort=-id&limit=10`],
    ["POST", `${BASE}/${SESSION}/rest/customer`],
    ["GET", `${BASE}/${SESSION}/rest/audit.log/7,2`],
    ["PATCH", `${BASE}/${SESSION}/rest/customer/7`],
    ["DELETE", `${BASE}/${SESSION}/rest/customer/7`],
  ])("%s %s goes to the orchestrator as is, with its credential", async (method, url) => {
    h = await startHarness();
    const auth = await signedIn(h);
    const withBody = method === "POST" || method === "PATCH";
    const response = await h.gateway.inject({
      method: method as "GET",
      url,
      headers: { ...auth, ...(withBody ? json : {}), "x-sf-service-token": "forged" },
      ...(withBody ? { payload: "{}" } : {}),
    });
    expect(response.statusCode).toBe(200);
    expect(h.projects.requests).toHaveLength(0);
    const [request] = h.sandbox.requests;
    expect(request?.path).toBe(url);
    expect(request?.method).toBe(method);
    expect(request?.headers["x-sf-service-token"]).toBe(SANDBOX_TOKEN);
    expect(request?.headers.authorization).toBe(auth.authorization);
  });

  it("needs a signed-in user; nothing is forwarded otherwise", async () => {
    h = await startHarness();
    const response = await h.gateway.inject({
      method: "GET",
      url: `${BASE}/${SESSION}/rest/customer`,
    });
    expect(response.statusCode).toBe(401);
    expect(h.sandbox.requests).toHaveLength(0);
  });

  it("a call body above 64 KB → 413 REQUEST_TOO_LARGE; 60 KB passes", async () => {
    h = await startHarness();
    const auth = await signedIn(h);
    const send = (size: number) =>
      h!.gateway.inject({
        method: "POST",
        url: `${BASE}/${SESSION}/rest/customer`,
        headers: { ...auth, ...json },
        payload: JSON.stringify({ note: "x".repeat(size) }),
      });
    const large = await send(66 * 1024);
    expect(large.statusCode).toBe(413);
    expect(large.json().code).toBe("REQUEST_TOO_LARGE");
    expect((await send(60 * 1024)).statusCode).toBe(200);
  });

  it("a start body above 1 KiB → 413 REQUEST_TOO_LARGE", async () => {
    h = await startHarness();
    const response = await h.gateway.inject({
      method: "POST",
      url: BASE,
      headers: { ...(await signedIn(h)), ...json },
      payload: JSON.stringify({ revision: 1, padding: "x".repeat(1100) }),
    });
    expect(response.statusCode).toBe(413);
    expect(response.json().code).toBe("REQUEST_TOO_LARGE");
    expect(h.sandbox.requests).toHaveLength(0);
  });

  it("API calls have their own per-client limit", async () => {
    h = await startHarness({ sandboxApiRateLimitPerMinute: 2 });
    const auth = await signedIn(h);
    const call = () =>
      h!.gateway.inject({ method: "GET", url: `${BASE}/${SESSION}/rest/customer`, headers: auth });
    expect((await call()).statusCode).toBe(200);
    expect((await call()).statusCode).toBe(200);
    const limited = await call();
    expect(limited.statusCode).toBe(429);
    expect(limited.json().code).toBe("RATE_LIMITED");
  });

  it("methods the contract doesn't use never reach the orchestrator", async () => {
    h = await startHarness();
    const auth = await signedIn(h);
    for (const [method, url] of [
      ["PUT", `${BASE}/${SESSION}/rest/customer/7`],
      ["PATCH", `${BASE}/${SESSION}/rest/customer`],
      ["POST", `${BASE}/${SESSION}/rest/customer/7`],
    ] as const) {
      const response = await h.gateway.inject({
        method,
        url,
        headers: { ...auth, ...json },
        payload: "{}",
      });
      // PUT matches nothing (404); the others fall to the projects wildcard, as for sandbox runs.
      if (method === "PUT") expect([404, 405]).toContain(response.statusCode);
    }
    expect(h.sandbox.requests).toHaveLength(0);
  });
});
