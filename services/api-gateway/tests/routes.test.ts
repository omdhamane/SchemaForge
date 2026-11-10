/**
 * T026 (FR-041, FR-042, FR-050; research R8, contracts/api.md §1 – §2, §5): the route table, the
 * header rules, the Origin check, per-route limits and upstream failures for the feature 004
 * upstreams. Engine behaviour is covered, unchanged, by proxy.test.ts and limits.test.ts.
 */
import { writeFileSync } from "node:fs";
import { Writable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  IDENTITY_TOKEN,
  PROJECT_TOKEN,
  accessToken,
  startHarness,
  type Harness,
} from "./support/mvp2.js";

let h: Harness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

const json = { "content-type": "application/json" };

describe("route table", () => {
  it.each([
    ["GET", "/api/v1/other"],
    ["GET", "/api/v1/auth"],
    ["GET", "/api/v1/auth/unknown"],
    ["DELETE", "/api/v1/auth/sign-in"],
    ["GET", "/api/v1/projectsx"],
  ])("%s %s → 404 NOT_FOUND, nothing forwarded", async (method, url) => {
    h = await startHarness();
    const response = await h.gateway.inject({ method: method as "GET", url });
    expect(response.statusCode).toBe(404);
    expect(response.json().code).toBe("NOT_FOUND");
    expect(h.identity.requests).toHaveLength(0);
    expect(h.projects.requests).toHaveLength(0);
  });

  it.each(["sign-up", "sign-in", "refresh", "sign-out"])(
    "POST /api/v1/auth/%s goes to identity-service without a user token",
    async (name) => {
      h = await startHarness();
      const body = '{"email":"a@example.com","password":"x"}';
      const response = await h.gateway.inject({
        method: "POST",
        url: `/api/v1/auth/${name}`,
        payload: body,
        headers: json,
      });
      expect(response.statusCode).toBe(200);
      const [request] = h.identity.requests;
      expect(request?.path).toBe(`/api/v1/auth/${name}`);
      expect(request?.body.toString()).toBe(body);
    },
  );

  it("forwards project paths byte for byte, including the query and encoded segments", async () => {
    h = await startHarness();
    const token = await accessToken(h.key);
    const url = "/api/v1/projects/a%2Fb/revisions?baseRevision=3&kind=autosave";
    await h.gateway.inject({
      method: "POST",
      url,
      payload: "{}",
      headers: { ...json, authorization: `Bearer ${token}` },
    });
    expect(h.projects.requests[0]?.path).toBe(url);
  });

  it.each(["GET", "POST", "PATCH"])("forwards %s on /api/v1/projects/*", async (method) => {
    h = await startHarness();
    const token = await accessToken(h.key);
    const response = await h.gateway.inject({
      method: method as "GET",
      url: "/api/v1/projects/0196f0a0-0000-7000-8000-000000000009",
      ...(method === "GET" ? {} : { payload: "{}" }),
      headers: { ...(method === "GET" ? {} : json), authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(200);
    expect(h.projects.requests[0]?.method).toBe(method);
  });
});

describe("headers", () => {
  it("identity gets its credential and the client address; client-sent copies are removed", async () => {
    h = await startHarness();
    await h.gateway.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: "{}",
      remoteAddress: "10.1.2.3",
      headers: {
        ...json,
        cookie: "sf_session=abc",
        "x-sf-service-token": "forged",
        "x-sf-client-address": "1.1.1.1",
        "x-request-id": "corr-auth",
      },
    });
    const headers = h.identity.requests[0]!.headers;
    expect(headers["x-sf-service-token"]).toBe(IDENTITY_TOKEN);
    expect(headers["x-sf-client-address"]).toBe("10.1.2.3");
    expect(headers.cookie).toBe("sf_session=abc");
    expect(headers["x-request-id"]).toBe("corr-auth");
    expect(headers.authorization).toBeUndefined();
  });

  it("projects get their credential and the user's token unchanged, but no cookie or client address", async () => {
    h = await startHarness();
    const token = await accessToken(h.key);
    await h.gateway.inject({
      method: "GET",
      url: "/api/v1/projects",
      headers: {
        authorization: `Bearer ${token}`,
        cookie: "sf_session=abc",
        "x-sf-service-token": "forged",
        "x-sf-client-address": "1.1.1.1",
      },
    });
    const headers = h.projects.requests[0]!.headers;
    expect(headers["x-sf-service-token"]).toBe(PROJECT_TOKEN);
    expect(headers.authorization).toBe(`Bearer ${token}`);
    expect(headers.cookie).toBeUndefined();
    expect(headers["x-sf-client-address"]).toBeUndefined();
  });

  it("passes Set-Cookie back from identity only", async () => {
    h = await startHarness();
    const cookie = "sf_session=t; HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth";
    h.identity.replies = [{ status: 200, body: "{}", headers: { "set-cookie": cookie } }];
    h.projects.replies = [{ status: 200, body: "{}", headers: { "set-cookie": "evil=1" } }];
    const auth = await h.gateway.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      payload: "{}",
      headers: json,
    });
    expect([auth.headers["set-cookie"]].flat()).toEqual([cookie]);
    const token = await accessToken(h.key);
    const projects = await h.gateway.inject({
      method: "GET",
      url: "/api/v1/projects",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(projects.headers["set-cookie"]).toBeUndefined();
  });

  it("passes upstream statuses, bodies and Retry-After through unchanged", async () => {
    h = await startHarness();
    const body = '{"code":"SIGN_IN_LOCKED","message":"m","correlationId":"c"}';
    h.identity.replies = [{ status: 429, body, headers: { "retry-after": "600" } }];
    const response = await h.gateway.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: "{}",
      headers: json,
    });
    expect(response.statusCode).toBe(429);
    expect(response.body).toBe(body);
    expect(response.headers["retry-after"]).toBe("600");
  });
});

describe("Origin check", () => {
  it.each(["/api/v1/auth/sign-in", "/api/v1/projects"])(
    "a different Origin on %s → 403 ORIGIN_REFUSED, nothing forwarded",
    async (url) => {
      h = await startHarness();
      const token = await accessToken(h.key);
      const response = await h.gateway.inject({
        method: "POST",
        url,
        payload: "{}",
        headers: {
          ...json,
          host: "localhost:8080",
          origin: "http://evil.example",
          authorization: `Bearer ${token}`,
        },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().code).toBe("ORIGIN_REFUSED");
      expect(h.identity.requests).toHaveLength(0);
      expect(h.projects.requests).toHaveLength(0);
    },
  );

  it("the app's own Origin, or none, is accepted", async () => {
    h = await startHarness();
    for (const headers of [{ origin: "http://localhost:8080" }, {}]) {
      const response = await h.gateway.inject({
        method: "POST",
        url: "/api/v1/auth/refresh",
        payload: "{}",
        headers: { ...json, host: "localhost:8080", ...headers },
      });
      expect(response.statusCode).toBe(200);
    }
  });
});

describe("limits", () => {
  it("auth and projects have separate per-client rate limits", async () => {
    h = await startHarness({ authRateLimitPerMinute: 2, projectRateLimitPerMinute: 3 });
    const sign = () =>
      h!.gateway.inject({
        method: "POST",
        url: "/api/v1/auth/sign-in",
        payload: "{}",
        headers: json,
      });
    expect((await sign()).statusCode).toBe(200);
    expect((await sign()).statusCode).toBe(200);
    const limited = await sign();
    expect(limited.statusCode).toBe(429);
    expect(limited.json().code).toBe("RATE_LIMITED");
    expect(limited.headers["retry-after"]).toBeTruthy();
    const token = await accessToken(h.key);
    const list = await h.gateway.inject({
      method: "GET",
      url: "/api/v1/projects",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(list.statusCode).toBe(200);
  });

  it("an identity body above 64 KB → 413 REQUEST_TOO_LARGE", async () => {
    h = await startHarness();
    const response = await h.gateway.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: "x".repeat(64 * 1024 + 1),
      headers: json,
    });
    expect(response.statusCode).toBe(413);
    expect(response.json().code).toBe("REQUEST_TOO_LARGE");
    expect(h.identity.requests).toHaveLength(0);
  });
});

describe("upstream failures", () => {
  it("an unreachable upstream → 503 SERVICE_UNAVAILABLE", async () => {
    h = await startHarness({ identityUrl: "http://127.0.0.1:9" });
    const response = await h.gateway.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: "{}",
      headers: { ...json, "x-request-id": "down-2" },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ code: "SERVICE_UNAVAILABLE", correlationId: "down-2" });
  });

  it("a slow upstream → 504 UPSTREAM_TIMEOUT", async () => {
    h = await startHarness({ upstreamTimeoutMs: 200 });
    h.identity.replies = [{ status: 200, body: "{}", delayMs: 1000 }];
    const response = await h.gateway.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: "{}",
      headers: json,
    });
    expect(response.statusCode).toBe(504);
    expect(response.json().code).toBe("UPSTREAM_TIMEOUT");
  });

  it("401 SERVICE_UNAUTHORIZED: re-reads the credential file and retries once", async () => {
    h = await startHarness();
    const refused = '{"code":"SERVICE_UNAUTHORIZED","message":"m","correlationId":"c"}';
    h.identity.replies = [
      { status: 401, body: refused },
      { status: 200, body: '{"ok":1}' },
    ];
    writeFileSync(h.identityTokenFile, "N".repeat(43));
    const response = await h.gateway.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: "{}",
      headers: json,
    });
    expect(response.statusCode).toBe(200);
    expect(h.identity.requests).toHaveLength(2);
    expect(h.identity.requests[1]!.headers["x-sf-service-token"]).toBe("N".repeat(43));
  });

  it("401 SERVICE_UNAUTHORIZED twice → 503 SERVICE_UNAVAILABLE", async () => {
    h = await startHarness();
    h.identity.replies = [{ status: 401, body: '{"code":"SERVICE_UNAUTHORIZED"}' }];
    const response = await h.gateway.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: "{}",
      headers: json,
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe("SERVICE_UNAVAILABLE");
    expect(h.identity.requests).toHaveLength(2);
  });

  it("other 401s (e.g. a refused user token) are passed through, not retried", async () => {
    h = await startHarness();
    h.identity.replies = [{ status: 401, body: '{"code":"INVALID_CREDENTIALS"}' }];
    const response = await h.gateway.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: "{}",
      headers: json,
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe("INVALID_CREDENTIALS");
    expect(h.identity.requests).toHaveLength(1);
  });
});

describe("logs", () => {
  it("each request line names its upstream and has no query string", async () => {
    const lines: string[] = [];
    const logStream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(...chunk.toString().split("\n").filter(Boolean));
        done();
      },
    });
    h = await startHarness({ logLevel: "info", logStream });
    const token = await accessToken(h.key);
    await h.gateway.inject({
      method: "GET",
      url: "/api/v1/projects?archived=true",
      headers: { authorization: `Bearer ${token}` },
    });
    await h.gateway.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: "{}",
      headers: json,
    });
    const requests = lines.map((l) => JSON.parse(l)).filter((l) => l.msg === "request");
    expect(requests.map((r) => [r.path, r.upstream])).toEqual([
      ["/api/v1/projects", "projects"],
      ["/api/v1/auth/sign-in", "identity"],
    ]);
    expect(lines.join("\n")).not.toContain(token);
  });
});
