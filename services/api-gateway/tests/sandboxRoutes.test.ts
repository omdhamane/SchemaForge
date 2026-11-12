/**
 * Feature 005 T029 (FR-001, FR-002, FR-042; contracts/api.md §1, research R15): the sandbox routes.
 * Routing, the Origin and access-token checks, the per-client limit and the body limit only; every
 * rule about runs lives in the orchestrator (Constitution II.4).
 */
import { afterEach, describe, expect, it } from "vitest";
import { SANDBOX_TOKEN, accessToken, startHarness, type Harness } from "./support/mvp2.js";

let h: Harness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

const PROJECT = "0196f0a0-0000-7000-8000-0000000000aa";
const RUN = "0196f0a0-0000-7000-8000-0000000000bb";
const json = { "content-type": "application/json" };

async function signedIn(harness: Harness) {
  return { authorization: `Bearer ${await accessToken(harness.key)}` };
}

describe("sandbox routes", () => {
  it.each([
    ["POST", `/api/v1/projects/${PROJECT}/sandbox-runs`],
    ["GET", `/api/v1/projects/${PROJECT}/sandbox-runs`],
    ["GET", `/api/v1/projects/${PROJECT}/sandbox-runs/${RUN}`],
    ["GET", `/api/v1/projects/${PROJECT}/sandbox-runs/${RUN}/script`],
    ["POST", `/api/v1/projects/${PROJECT}/sandbox-runs/${RUN}/cancel`],
  ])(
    "%s %s goes to the orchestrator with its credential and the user's token",
    async (method, url) => {
      h = await startHarness();
      const auth = await signedIn(h);
      const response = await h.gateway.inject({
        method: method as "GET",
        url,
        headers: { ...auth, ...(method === "POST" ? json : {}), "x-sf-service-token": "forged" },
        ...(method === "POST" ? { payload: "{}" } : {}),
      });
      expect(response.statusCode).toBe(200);
      expect(h.projects.requests).toHaveLength(0);
      const [request] = h.sandbox.requests;
      expect(request?.path).toBe(url);
      expect(request?.headers["x-sf-service-token"]).toBe(SANDBOX_TOKEN);
      expect(request?.headers.authorization).toBe(auth.authorization);
      expect(request?.headers.cookie).toBeUndefined();
    },
  );

  it("other project paths still go to project-service", async () => {
    h = await startHarness();
    const response = await h.gateway.inject({
      method: "GET",
      url: `/api/v1/projects/${PROJECT}/revisions`,
      headers: await signedIn(h),
    });
    expect(response.statusCode).toBe(200);
    expect(h.sandbox.requests).toHaveLength(0);
    expect(h.projects.requests).toHaveLength(1);
  });

  it("needs a signed-in user; nothing is forwarded otherwise", async () => {
    h = await startHarness();
    const response = await h.gateway.inject({
      method: "POST",
      url: `/api/v1/projects/${PROJECT}/sandbox-runs`,
      headers: json,
      payload: "{}",
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe("NOT_SIGNED_IN");
    expect(h.sandbox.requests).toHaveLength(0);
  });

  it("refuses another site's Origin", async () => {
    h = await startHarness();
    const response = await h.gateway.inject({
      method: "POST",
      url: `/api/v1/projects/${PROJECT}/sandbox-runs`,
      headers: { ...(await signedIn(h)), ...json, origin: "https://evil.example" },
      payload: "{}",
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe("ORIGIN_REFUSED");
    expect(h.sandbox.requests).toHaveLength(0);
  });

  it("run requests have their own per-client limit; polling isn't counted against it", async () => {
    h = await startHarness({ sandboxRateLimitPerMinute: 2 });
    const auth = await signedIn(h);
    const request = () =>
      h!.gateway.inject({
        method: "POST",
        url: `/api/v1/projects/${PROJECT}/sandbox-runs`,
        headers: { ...auth, ...json },
        payload: "{}",
      });
    expect((await request()).statusCode).toBe(200);
    expect((await request()).statusCode).toBe(200);
    const limited = await request();
    expect(limited.statusCode).toBe(429);
    expect(limited.json().code).toBe("RATE_LIMITED");
    expect(limited.headers["retry-after"]).toBeTruthy();
    const poll = await h.gateway.inject({
      method: "GET",
      url: `/api/v1/projects/${PROJECT}/sandbox-runs/${RUN}`,
      headers: auth,
    });
    expect(poll.statusCode).toBe(200);
  });

  it("a run request body above 1 KiB → 413 REQUEST_TOO_LARGE", async () => {
    h = await startHarness();
    const response = await h.gateway.inject({
      method: "POST",
      url: `/api/v1/projects/${PROJECT}/sandbox-runs`,
      headers: { ...(await signedIn(h)), ...json },
      payload: JSON.stringify({ revision: 1, padding: "x".repeat(1100) }),
    });
    expect(response.statusCode).toBe(413);
    expect(response.json().code).toBe("REQUEST_TOO_LARGE");
    expect(h.sandbox.requests).toHaveLength(0);
  });

  it("an unreachable orchestrator → 503 SERVICE_UNAVAILABLE", async () => {
    h = await startHarness({ sandboxUrl: "http://127.0.0.1:9" });
    const response = await h.gateway.inject({
      method: "GET",
      url: `/api/v1/projects/${PROJECT}/sandbox-runs`,
      headers: await signedIn(h),
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe("SERVICE_UNAVAILABLE");
  });

  it("a method the contract doesn't use → 404", async () => {
    h = await startHarness();
    const response = await h.gateway.inject({
      method: "DELETE",
      url: `/api/v1/projects/${PROJECT}/sandbox-runs/${RUN}`,
      headers: await signedIn(h),
    });
    expect([404, 405]).toContain(response.statusCode);
    expect(h.sandbox.requests).toHaveLength(0);
  });
});
