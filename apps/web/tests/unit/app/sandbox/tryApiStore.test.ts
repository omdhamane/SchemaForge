/**
 * Feature 013 (US1 – US4; FR-005, FR-020 – FR-036): the Try API store and its endpoints — start on
 * open, endpoints per table, building requests from the form, the timed reply, expiry, and ending
 * the session on close.
 */
import { describe, expect, it, vi } from "vitest";
import { buildRequest, endpointsOf, pretty } from "@/app/tryApi/endpoints";
import type { ApiSession, TryApiApi } from "@/app/tryApi/tryApiApi";
import { createTryApiStore, failureText } from "@/app/tryApi/tryApiStore";

const session = (extra: Partial<ApiSession> = {}): ApiSession => ({
  id: "s-1",
  projectId: "p-1",
  revision: 4,
  status: "ready",
  createdAt: "2026-12-20T10:00:00.000Z",
  expiresAt: "2026-12-20T10:15:00.000Z",
  endedAt: null,
  endReason: null,
  tables: [
    {
      name: "person",
      path: "person",
      primaryKey: ["id"],
      columns: [
        { name: "id", type: "integer", nullable: false, generated: true },
        { name: "name", type: "character varying(40)", nullable: false, generated: false },
        { name: "active", type: "boolean", nullable: true, generated: false },
      ],
    },
    {
      name: "log",
      path: "log",
      primaryKey: [],
      columns: [{ name: "line", type: "text", nullable: true, generated: false }],
    },
  ],
  limits: {
    requestTimeoutMs: 5000,
    maxRequestBytes: 65536,
    maxResponseBytes: 262144,
    maxRows: 100,
    requestsPerMinute: 120,
  },
  ...extra,
});

/** Five minutes into the session: tests must not depend on today's date. */
const clock = () => Date.parse("2026-12-20T10:05:00.000Z");

function fakeApi(overrides: Partial<TryApiApi> = {}): TryApiApi {
  return {
    start: vi.fn(async () => ({ kind: "ok" as const, session: session() })),
    end: vi.fn(async () => undefined),
    openapi: vi.fn(async () => ({ kind: "ok" as const, text: '{"openapi":"3.1.0"}' })),
    send: vi.fn(async () => ({
      kind: "reply" as const,
      status: 200,
      text: '{"items":[],"limit":25,"offset":0,"hasMore":false}',
      elapsedMs: 12,
    })),
    ...overrides,
  };
}

describe("endpoints", () => {
  it("five per table with a primary key, list and create without one", () => {
    const endpoints = endpointsOf(session());
    expect(endpoints.map((e) => e.id)).toEqual([
      "person:list",
      "person:get",
      "person:create",
      "person:update",
      "person:delete",
      "log:list",
      "log:create",
    ]);
    expect(endpoints[1]!.label).toBe("GET /rest/person/{id} — get one person");
  });

  it("builds the path from the key and the query, and checks the JSON body", () => {
    const [list, get, create] = endpointsOf(session());
    expect(buildRequest(list!, { key: "", query: "?name.ilike=a%&limit=5", body: "" })).toEqual({
      ok: true,
      method: "GET",
      path: "rest/person?name.ilike=a%25&limit=5",
      body: null,
    });
    expect(buildRequest(get!, { key: " ", query: "", body: "" })).toEqual({
      ok: false,
      message: "Enter the primary key (id).",
    });
    expect(buildRequest(get!, { key: "a/b", query: "", body: "" })).toMatchObject({
      path: "rest/person/a%2Fb",
    });
    expect(buildRequest(create!, { key: "", query: "", body: "[1]" })).toEqual({
      ok: false,
      message: "The JSON body must be an object.",
    });
    expect(buildRequest(create!, { key: "", query: "", body: "{" })).toMatchObject({ ok: false });
  });

  it("pretty-prints JSON and leaves other text alone", () => {
    expect(pretty('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(pretty("plain")).toBe("plain");
  });
});

describe("tryApiStore", () => {
  it("opening starts a session and selects the first endpoint", async () => {
    const api = fakeApi();
    const store = createTryApiStore({ now: clock, api, download: vi.fn() });
    await store.getState().openDialog("p-1");
    expect(api.start).toHaveBeenCalledWith("p-1");
    expect(store.getState()).toMatchObject({
      open: true,
      phase: "ready",
      endpointId: "person:list",
    });
    // Opening again keeps the same session.
    await store.getState().openDialog("p-1");
    expect(api.start).toHaveBeenCalledTimes(1);
  });

  it("the create endpoint starts with a body of the columns to set", async () => {
    const store = createTryApiStore({ now: clock, api: fakeApi(), download: vi.fn() });
    await store.getState().openDialog("p-1");
    store.getState().selectEndpoint("person:create");
    expect(JSON.parse(store.getState().body)).toEqual({ name: "", active: false });
  });

  it("Send shows the status, the time and the pretty JSON", async () => {
    const api = fakeApi();
    const store = createTryApiStore({ now: clock, api, download: vi.fn() });
    await store.getState().openDialog("p-1");
    store.getState().setField("query", "sort=-id");
    await store.getState().send();
    expect(api.send).toHaveBeenCalledWith("p-1", "s-1", {
      ok: true,
      method: "GET",
      path: "rest/person?sort=-id",
      body: null,
    });
    expect(store.getState().response).toMatchObject({ status: 200, elapsedMs: 12 });
    expect(store.getState().response!.body).toContain('\n  "items": []');
  });

  it("a form error doesn't send", async () => {
    const api = fakeApi();
    const store = createTryApiStore({ now: clock, api, download: vi.fn() });
    await store.getState().openDialog("p-1");
    store.getState().selectEndpoint("person:get");
    await store.getState().send();
    expect(api.send).not.toHaveBeenCalled();
    expect(store.getState().formError).toBe("Enter the primary key (id).");
  });

  it("a 410 reply ends the session", async () => {
    const api = fakeApi({
      send: vi.fn(async () => ({
        kind: "reply" as const,
        status: 410,
        text: '{"code":"API_SESSION_ENDED","message":"The API session expired."}',
        elapsedMs: 3,
      })),
    });
    const store = createTryApiStore({ now: clock, api, download: vi.fn() });
    await store.getState().openDialog("p-1");
    await store.getState().send();
    expect(store.getState().phase).toBe("ended");
    expect(store.getState().message).toBe("This API session expired after 15 minutes.");
  });

  it("the session ends by itself after 15 minutes", async () => {
    const store = createTryApiStore({ now: clock, api: fakeApi(), download: vi.fn() });
    await store.getState().openDialog("p-1");
    store.getState().tick(Date.parse("2026-12-20T10:14:59.000Z"));
    expect(store.getState().phase).toBe("ready");
    store.getState().tick(Date.parse("2026-12-20T10:15:00.000Z"));
    expect(store.getState().phase).toBe("ended");
  });

  it("closing ends the session; leaving the page ends it with keepalive", async () => {
    const api = fakeApi();
    const store = createTryApiStore({ now: clock, api, download: vi.fn() });
    await store.getState().openDialog("p-1");
    await store.getState().close();
    expect(api.end).toHaveBeenCalledWith("p-1", "s-1");
    expect(store.getState()).toMatchObject({ open: false, phase: "idle", session: null });

    await store.getState().openDialog("p-1");
    store.getState().endOnUnload();
    expect(api.end).toHaveBeenLastCalledWith("p-1", "s-1", true);
  });

  it("a refused start says why; Download OpenAPI saves the file", async () => {
    const refused = createTryApiStore({
      api: fakeApi({
        start: vi.fn(async () => ({
          kind: "refused" as const,
          code: "API_SESSION_QUOTA",
          message: "You already have an active API session.",
        })),
      }),
      download: vi.fn(),
    });
    await refused.getState().openDialog("p-1");
    expect(refused.getState()).toMatchObject({
      phase: "failed",
      message: "You already have an active API session.",
    });

    const download = vi.fn();
    const store = createTryApiStore({
      now: clock,
      api: fakeApi(),
      download,
      fileName: (extension) => `Shop.${extension}`,
    });
    await store.getState().openDialog("p-1");
    await store.getState().downloadOpenApi();
    expect(download).toHaveBeenCalledWith(expect.any(Blob), "Shop.openapi.json");
    expect(failureText({ kind: "unavailable" })).toMatch(/can't be reached/);
  });
});
