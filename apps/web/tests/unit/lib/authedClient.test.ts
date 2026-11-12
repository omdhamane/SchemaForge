/**
 * T012 (FR-005, FR-041): the authenticated API wrapper used by the identity and projects clients.
 *
 * It adds the bearer token and a correlation ID, renews the access token once after a 401
 * TOKEN_EXPIRED or NOT_SIGNED_IN and retries once, passes SESSION_EXPIRED through, and never
 * touches browser storage (research R5).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuthedFetch } from "@/lib/api/authedClient";
import { createProjectsClient } from "@/lib/api/projectsClient";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const error = (status: number, code: string) =>
  json(status, { code, message: code, correlationId: "c-1" });

let calls: Request[];
let replies: Response[];
const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = input instanceof Request ? input : new Request(input, init);
  calls.push(request);
  return replies.shift() ?? json(200, { ok: true });
});

beforeEach(() => {
  calls = [];
  replies = [];
  fetchStub.mockClear();
  vi.spyOn(Storage.prototype, "getItem");
  vi.spyOn(Storage.prototype, "setItem");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createAuthedFetch", () => {
  it("adds the bearer token and a well-formed X-Request-ID", async () => {
    const authed = createAuthedFetch({
      getToken: () => "token-1",
      renew: vi.fn(),
      fetchImpl: fetchStub,
    });
    await authed(new Request("http://localhost/api/v1/auth/me"));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer token-1");
    expect(calls[0]!.headers.get("x-request-id")).toMatch(/^[A-Za-z0-9._-]{1,64}$/);
  });

  it("sends no Authorization header while signed out", async () => {
    const authed = createAuthedFetch({
      getToken: () => null,
      renew: vi.fn(),
      fetchImpl: fetchStub,
    });
    await authed(new Request("http://localhost/api/v1/projects"));
    expect(calls[0]!.headers.has("authorization")).toBe(false);
  });

  it.each(["TOKEN_EXPIRED", "NOT_SIGNED_IN"])(
    "renews once after 401 %s and retries the same request once with the new token",
    async (code) => {
      let token = "old";
      const renew = vi.fn(async () => {
        token = "new";
        return true;
      });
      replies = [error(401, code), json(201, { saved: true })];
      const authed = createAuthedFetch({ getToken: () => token, renew, fetchImpl: fetchStub });
      const response = await authed(
        new Request("http://localhost/api/v1/projects", { method: "POST", body: '{"a":1}' }),
      );
      expect(response.status).toBe(201);
      expect(renew).toHaveBeenCalledTimes(1);
      expect(calls).toHaveLength(2);
      expect(calls[1]!.headers.get("authorization")).toBe("Bearer new");
      expect(await calls[1]!.text()).toBe('{"a":1}');
      expect(calls[1]!.headers.get("x-request-id")).toBe(calls[0]!.headers.get("x-request-id"));
    },
  );

  it("does not retry a second time when the retry is refused again", async () => {
    const renew = vi.fn(async () => true);
    replies = [error(401, "TOKEN_EXPIRED"), error(401, "TOKEN_EXPIRED")];
    const authed = createAuthedFetch({ getToken: () => "t", renew, fetchImpl: fetchStub });
    const response = await authed(new Request("http://localhost/api/v1/projects"));
    expect(response.status).toBe(401);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
  });

  it("returns the original 401 without retrying when renewal fails (session expired)", async () => {
    const renew = vi.fn(async () => false);
    replies = [error(401, "TOKEN_EXPIRED")];
    const authed = createAuthedFetch({ getToken: () => "t", renew, fetchImpl: fetchStub });
    const response = await authed(new Request("http://localhost/api/v1/projects"));
    expect(response.status).toBe(401);
    expect(((await response.json()) as { code: string }).code).toBe("TOKEN_EXPIRED");
    expect(calls).toHaveLength(1);
  });

  it("passes 401 SESSION_EXPIRED and other errors through unchanged, without renewing", async () => {
    const renew = vi.fn(async () => true);
    replies = [error(401, "SESSION_EXPIRED"), error(404, "PROJECT_NOT_FOUND")];
    const authed = createAuthedFetch({ getToken: () => "t", renew, fetchImpl: fetchStub });
    expect((await authed(new Request("http://localhost/api/v1/auth/refresh"))).status).toBe(401);
    expect((await authed(new Request("http://localhost/api/v1/projects/x"))).status).toBe(404);
    expect(renew).not.toHaveBeenCalled();
  });

  it("never reads or writes localStorage or sessionStorage", async () => {
    replies = [error(401, "TOKEN_EXPIRED"), json(200, {})];
    const authed = createAuthedFetch({
      getToken: () => "t",
      renew: async () => true,
      fetchImpl: fetchStub,
    });
    await authed(new Request("http://localhost/api/v1/projects"));
    expect(Storage.prototype.getItem).not.toHaveBeenCalled();
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
  });
});

describe("generated-path clients", () => {
  it("projects client calls the typed path on the page's own origin with the token", async () => {
    replies = [json(200, { projects: [] })];
    const client = createProjectsClient({
      getToken: () => "tok",
      renew: async () => false,
      fetchImpl: fetchStub,
    });
    const { data } = await client.GET("/api/v1/projects", {
      params: { query: { archived: true } },
    });
    expect(data).toEqual({ projects: [] });
    const url = new URL(calls[0]!.url);
    expect(url.origin).toBe(window.location.origin);
    expect(url.pathname).toBe("/api/v1/projects");
    expect(url.searchParams.get("archived")).toBe("true");
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer tok");
  });
});
