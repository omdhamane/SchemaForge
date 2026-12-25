/**
 * Feature 018 T022 (FR-001, FR-030): the SQL Worksheet routes. Routing, the Origin and
 * access-token checks, the per-client limit and the body limits only; sessions, the query gate,
 * quotas and the per-worker budget live in the orchestrator, the engine and the worker
 * (Constitution II.4).
 */
import { afterEach, describe, expect, it } from "vitest";
import { SANDBOX_TOKEN, accessToken, startHarness, type Harness } from "./support/mvp2.js";

let h: Harness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

const PROJECT = "0196f0a0-0000-7000-8000-0000000000aa";
const SESSION = "0196f0a0-0000-7000-8000-0000000000dd";
const QUERY = "0196f0a0-0000-7000-8000-0000000000ee";
const BASE = `/api/v1/projects/${PROJECT}/worksheet-sessions`;
const json = { "content-type": "application/json" };

async function signedIn(harness: Harness) {
  return { authorization: `Bearer ${await accessToken(harness.key)}` };
}

describe("SQL Worksheet routes", () => {
  it.each([
    ["POST", BASE],
    ["GET", `${BASE}/${SESSION}`],
    ["DELETE", `${BASE}/${SESSION}`],
    ["POST", `${BASE}/${SESSION}/queries`],
    ["DELETE", `${BASE}/${SESSION}/queries/${QUERY}`],
  ])("%s %s goes to the orchestrator as is, with its credential", async (method, url) => {
    h = await startHarness();
    const auth = await signedIn(h);
    const withBody = method === "POST";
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
    expect(request?.headers.cookie).toBeUndefined();
  });

  it("the query's SQL reaches the orchestrator byte for byte", async () => {
    h = await startHarness();
    const payload = JSON.stringify({
      queryId: QUERY,
      sql: "SELECT 'é;😀' AS s; -- not a second statement",
    });
    await h.gateway.inject({
      method: "POST",
      url: `${BASE}/${SESSION}/queries`,
      headers: { ...(await signedIn(h)), ...json },
      payload,
    });
    expect(h.sandbox.requests[0]?.body.toString("utf8")).toBe(payload);
  });

  it("needs a signed-in user; nothing is forwarded otherwise", async () => {
    h = await startHarness();
    const response = await h.gateway.inject({
      method: "POST",
      url: `${BASE}/${SESSION}/queries`,
      headers: json,
      payload: JSON.stringify({ queryId: QUERY, sql: "SELECT 1" }),
    });
    expect(response.statusCode).toBe(401);
    expect(h.sandbox.requests).toHaveLength(0);
  });

  it("a query body above 256 KB → 413 REQUEST_TOO_LARGE; 200 KB passes", async () => {
    h = await startHarness();
    const auth = await signedIn(h);
    const send = (size: number) =>
      h!.gateway.inject({
        method: "POST",
        url: `${BASE}/${SESSION}/queries`,
        headers: { ...auth, ...json },
        payload: JSON.stringify({ queryId: QUERY, sql: `SELECT '${"x".repeat(size)}'` }),
      });
    const large = await send(260 * 1024);
    expect(large.statusCode).toBe(413);
    expect(large.json().code).toBe("REQUEST_TOO_LARGE");
    expect((await send(200 * 1024)).statusCode).toBe(200);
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

  it("worksheet requests have their own per-client limit", async () => {
    h = await startHarness({ worksheetRateLimitPerMinute: 2, sandboxApiRateLimitPerMinute: 100 });
    const auth = await signedIn(h);
    const get = () =>
      h!.gateway.inject({ method: "GET", url: `${BASE}/${SESSION}`, headers: auth });
    expect((await get()).statusCode).toBe(200);
    expect((await get()).statusCode).toBe(200);
    const limited = await get();
    expect(limited.statusCode).toBe(429);
    expect(limited.json().code).toBe("RATE_LIMITED");
    // API sessions keep their own budget.
    const api = await h.gateway.inject({
      method: "GET",
      url: `/api/v1/projects/${PROJECT}/api-sessions/${SESSION}`,
      headers: auth,
    });
    expect(api.statusCode).toBe(200);
  });

  it("methods the contract doesn't use never reach the orchestrator", async () => {
    h = await startHarness();
    const auth = await signedIn(h);
    for (const [method, url] of [
      ["PUT", `${BASE}/${SESSION}/queries`],
      ["GET", `${BASE}/${SESSION}/queries/${QUERY}`],
      ["PATCH", `${BASE}/${SESSION}`],
    ] as const) {
      await h.gateway.inject({ method, url, headers: { ...auth, ...json }, payload: "{}" });
    }
    expect(h.sandbox.requests).toHaveLength(0);
  });
});
