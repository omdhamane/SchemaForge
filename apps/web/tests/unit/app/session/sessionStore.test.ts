/**
 * T038 (FR-005, US1 AS5; research R5, R12): the session store keeps the access token in memory,
 * renews it only while the user is active, ends the session in every tab on sign-out, and never
 * touches browser storage.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionStore, type SessionStore } from "@/app/session/sessionStore";
import { createEditorStore } from "@/app/store";

const MINUTE = 60_000;

interface Call {
  url: string;
  method: string;
  body: string;
  authorization: string | null;
}

let calls: Call[];
let replies: Array<{ status: number; body?: unknown }>;
let now: number;

const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = input instanceof Request ? input : new Request(input, init);
  calls.push({
    url: new URL(request.url).pathname,
    method: request.method,
    body: await request.text(),
    authorization: request.headers.get("authorization"),
  });
  const reply = replies.shift() ?? { status: 500, body: { code: "INTERNAL_ERROR" } };
  return reply.status === 204
    ? new Response(null, { status: 204 })
    : new Response(JSON.stringify(reply.body ?? {}), {
        status: reply.status,
        headers: { "content-type": "application/json" },
      });
});

function session(token: string, expiresInMs = 15 * MINUTE) {
  return {
    status: 200,
    body: {
      accessToken: token,
      expiresAt: new Date(now + expiresInMs).toISOString(),
      user: { id: "u-1", email: "ana@example.com" },
    },
  };
}

class FakeChannel {
  static all: FakeChannel[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  posted: unknown[] = [];
  constructor() {
    FakeChannel.all.push(this);
  }
  postMessage(data: unknown) {
    this.posted.push(data);
    for (const other of FakeChannel.all) {
      if (other !== this) other.onmessage?.(new MessageEvent("message", { data }));
    }
  }
  close() {}
}

let store: SessionStore;
const make = () =>
  createSessionStore({
    fetchImpl: fetchStub,
    now: () => now,
    channel: new FakeChannel() as unknown as BroadcastChannel,
    window,
  });

beforeEach(() => {
  vi.useFakeTimers();
  now = Date.UTC(2026, 10, 10, 12, 0, 0);
  vi.setSystemTime(now);
  calls = [];
  replies = [];
  fetchStub.mockClear();
  FakeChannel.all = [];
  vi.spyOn(Storage.prototype, "getItem");
  vi.spyOn(Storage.prototype, "setItem");
  vi.spyOn(Storage.prototype, "removeItem");
});

afterEach(() => {
  store?.getState().dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const advance = async (ms: number) => {
  now += ms;
  await vi.advanceTimersByTimeAsync(ms);
};

describe("start", () => {
  it("tries one refresh: a valid cookie signs the user in", async () => {
    replies = [session("t-1")];
    store = make();
    expect(store.getState().status).toBe("unknown");
    await store.getState().start();
    expect(calls.map((c) => c.url)).toEqual(["/api/v1/auth/refresh"]);
    expect(store.getState().status).toBe("signedIn");
    expect(store.getState().user).toEqual({ id: "u-1", email: "ana@example.com" });
    expect(store.getState().getToken()).toBe("t-1");
  });

  it("without a session the user is signed out", async () => {
    replies = [{ status: 401, body: { code: "SESSION_EXPIRED" } }];
    store = make();
    await store.getState().start();
    expect(store.getState().status).toBe("signedOut");
    expect(store.getState().getToken()).toBeNull();
  });

  it("an unreachable service counts as signed out", async () => {
    fetchStub.mockRejectedValueOnce(new TypeError("network"));
    store = make();
    await store.getState().start();
    expect(store.getState().status).toBe("signedOut");
  });
});

describe("sign-in, sign-up and their errors", () => {
  it("sign-in keeps the token in memory and reports success", async () => {
    replies = [session("t-2")];
    store = make();
    const outcome = await store.getState().signIn("ana@example.com", "secret passphrase");
    expect(outcome).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({ url: "/api/v1/auth/sign-in", method: "POST" });
    expect(JSON.parse(calls[0]!.body)).toEqual({
      email: "ana@example.com",
      password: "secret passphrase",
    });
    expect(store.getState().getToken()).toBe("t-2");
  });

  it("returns the server's code, message, field and Retry-After on refusal", async () => {
    replies = [
      {
        status: 429,
        body: {
          code: "SIGN_IN_LOCKED",
          message: "Too many attempts. Try again in 15 minutes.",
          correlationId: "c",
        },
      },
    ];
    fetchStub.mockImplementationOnce(async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      calls.push({
        url: new URL(request.url).pathname,
        method: request.method,
        body: "",
        authorization: null,
      });
      return new Response(JSON.stringify(replies.shift()!.body), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "840" },
      });
    });
    store = make();
    const outcome = await store.getState().signIn("ana@example.com", "x");
    expect(outcome).toEqual({
      ok: false,
      code: "SIGN_IN_LOCKED",
      message: "Too many attempts. Try again in 15 minutes.",
      retryAfterSeconds: 840,
    });
    expect(store.getState().status).not.toBe("signedIn");
  });

  it("sign-up returns the field of a validation error", async () => {
    replies = [
      {
        status: 422,
        body: {
          code: "PASSWORD_LENGTH",
          message: "Use 12 to 128 characters.",
          path: "/password",
          correlationId: "c",
        },
      },
    ];
    store = make();
    const outcome = await store.getState().signUp("ana@example.com", "short");
    expect(outcome).toEqual({
      ok: false,
      code: "PASSWORD_LENGTH",
      message: "Use 12 to 128 characters.",
      path: "/password",
    });
  });

  it("a network failure is reported as a generic error", async () => {
    fetchStub.mockRejectedValueOnce(new TypeError("network"));
    store = make();
    const outcome = await store.getState().signIn("ana@example.com", "x");
    expect(outcome).toMatchObject({ ok: false, code: "NETWORK" });
  });
});

describe("renewal (FR-005, analysis H4)", () => {
  it("renews 60 s before expiry when the user was active in the last 15 minutes", async () => {
    replies = [session("t-1"), session("t-2")];
    store = make();
    await store.getState().start();
    await advance(10 * MINUTE);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    await advance(4 * MINUTE);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe("/api/v1/auth/refresh");
    expect(store.getState().getToken()).toBe("t-2");
  });

  it("does not renew at all while nobody touches the app (8 days)", async () => {
    replies = [session("t-1")];
    store = make();
    await store.getState().start();
    await advance(8 * 24 * 60 * MINUTE);
    expect(calls).toHaveLength(1);
  });

  it("a request after the token lapsed renews once and retries (via renew())", async () => {
    replies = [session("t-1"), session("t-2")];
    store = make();
    await store.getState().start();
    await advance(30 * MINUTE);
    expect(await store.getState().renew()).toBe(true);
    expect(store.getState().getToken()).toBe("t-2");
  });

  it("runs one renewal at a time", async () => {
    replies = [session("t-1"), session("t-2")];
    store = make();
    await store.getState().start();
    const results = await Promise.all([store.getState().renew(), store.getState().renew()]);
    expect(results).toEqual([true, true]);
    expect(calls.filter((c) => c.url === "/api/v1/auth/refresh")).toHaveLength(2);
  });

  it("SESSION_EXPIRED on renewal signs out but leaves the editor's model and dirty flag alone", async () => {
    replies = [session("t-1"), { status: 401, body: { code: "SESSION_EXPIRED" } }];
    store = make();
    const editor = createEditorStore();
    const before = editor.getState();
    await store.getState().start();
    expect(await store.getState().renew()).toBe(false);
    expect(store.getState().status).toBe("signedOut");
    expect(store.getState().getToken()).toBeNull();
    expect(editor.getState().model).toBe(before.model);
    expect(editor.getState()).toBe(before);
  });

  it("the activity listeners record only that something happened", () => {
    store = make();
    const event = new KeyboardEvent("keydown", { key: "p" });
    window.dispatchEvent(event);
    expect(JSON.stringify(store.getState())).not.toContain('"p"');
  });
});

describe("sign-out (US1 AS5)", () => {
  it("revokes the session, clears the token and tells the other tabs", async () => {
    replies = [session("t-1"), { status: 204 }];
    store = make();
    await store.getState().start();
    await store.getState().signOut();
    expect(calls[1]).toMatchObject({ url: "/api/v1/auth/sign-out", method: "POST" });
    expect(store.getState().status).toBe("signedOut");
    expect(store.getState().getToken()).toBeNull();
    expect(FakeChannel.all[0]!.posted).toEqual([{ type: "signed-out" }]);
  });

  it("a signed-out message from another tab clears this tab's token at once", async () => {
    replies = [session("t-1")];
    store = make();
    await store.getState().start();
    const otherTab = new FakeChannel();
    otherTab.postMessage({ type: "signed-out" });
    expect(store.getState().status).toBe("signedOut");
    expect(store.getState().getToken()).toBeNull();
  });

  it("signs out locally even if the server can't be reached", async () => {
    replies = [session("t-1")];
    store = make();
    await store.getState().start();
    fetchStub.mockRejectedValueOnce(new TypeError("network"));
    await store.getState().signOut();
    expect(store.getState().status).toBe("signedOut");
  });
});

it("never reads or writes localStorage or sessionStorage", async () => {
  replies = [session("t-1"), session("t-2"), { status: 204 }];
  store = make();
  await store.getState().start();
  await store.getState().renew();
  await store.getState().signOut();
  expect(Storage.prototype.getItem).not.toHaveBeenCalled();
  expect(Storage.prototype.setItem).not.toHaveBeenCalled();
  expect(Storage.prototype.removeItem).not.toHaveBeenCalled();
});
