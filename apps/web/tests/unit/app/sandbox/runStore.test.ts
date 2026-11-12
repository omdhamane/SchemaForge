/**
 * T039 (FR-020, FR-051; contracts/editor-ui.md §2): the sandbox run store — requesting a run,
 * polling every second with If-None-Match while it is unfinished, stopping on a final status, on
 * close and while the tab is hidden, and announcing each status change once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunDetail, SandboxApi } from "@/app/sandbox/sandboxApi";
import { createRunStore, statusText } from "@/app/sandbox/runStore";

const run = (status: RunDetail["status"], extra: Partial<RunDetail> = {}): RunDetail => ({
  id: "run-1",
  projectId: "p-1",
  revision: 3,
  status,
  failureCode: null,
  limitReached: null,
  queuePosition: null,
  scriptSha256: "a".repeat(64),
  scriptBytes: 40,
  queuedAt: "2026-11-12T10:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  expiresAt: "2026-11-13T10:00:00.000Z",
  warnings: [],
  log: [],
  result: null,
  ...extra,
});

function fakeApi(
  sequence: Array<RunDetail | "notModified">,
): SandboxApi & { gets: Array<string | undefined> } {
  const gets: Array<string | undefined> = [];
  let i = 0;
  return {
    gets,
    request: vi.fn(async () => ({ kind: "queued" as const, run: run("queued") })),
    get: vi.fn(async (_p: string, _r: string, etag?: string) => {
      gets.push(etag);
      const next = sequence[Math.min(i++, sequence.length - 1)]!;
      return next === "notModified"
        ? { kind: "notModified" as const }
        : { kind: "ok" as const, run: next, etag: `"${next.status}"` };
    }),
    script: vi.fn(async () => ({ kind: "ok" as const, text: "BEGIN;\nCOMMIT;\n" })),
    list: vi.fn(async () => ({ kind: "ok" as const, runs: [] })),
    cancel: vi.fn(async () => ({ kind: "ok" as const, run: run("cancelled") })),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("run store", () => {
  it("requests a run, polls every second with the last ETag, and stops when it is final", async () => {
    const api = fakeApi([
      run("running"),
      "notModified",
      run("succeeded", { result: { tables: [] } }),
    ]);
    const store = createRunStore(api, document);
    await store.getState().start("p-1", null);
    expect(api.request).toHaveBeenCalledWith("p-1", null);
    expect(store.getState().run?.status).toBe("queued");

    await vi.advanceTimersByTimeAsync(1000);
    expect(store.getState().run?.status).toBe("running");
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.getState().run?.status).toBe("running");
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.getState().run?.status).toBe("succeeded");
    expect(api.gets).toEqual([undefined, '"running"', '"running"']);

    await vi.advanceTimersByTimeAsync(5000);
    expect(api.get).toHaveBeenCalledTimes(3);
  });

  it("announces each status change once", async () => {
    const api = fakeApi([
      run("running"),
      run("running"),
      run("failed", { failureCode: "SQL_ERROR" }),
    ]);
    const store = createRunStore(api, document);
    await store.getState().start("p-1", null);
    expect(store.getState().announcement).toBe("Sandbox run queued");
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.getState().announcement).toBe("Sandbox run running");
    const seen = store.getState().announcementId;
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.getState().announcementId).toBe(seen);
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.getState().announcement).toBe("Sandbox run failed");
  });

  it("stops polling when the panel closes", async () => {
    const api = fakeApi([run("running")]);
    const store = createRunStore(api, document);
    await store.getState().start("p-1", null);
    store.getState().close();
    await vi.advanceTimersByTimeAsync(3000);
    expect(api.get).not.toHaveBeenCalled();
  });

  it("pauses while the tab is hidden and resumes when it is visible again", async () => {
    const api = fakeApi([run("running")]);
    const store = createRunStore(api, document);
    await store.getState().start("p-1", null);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(3000);
    expect(api.get).not.toHaveBeenCalled();
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("keeps a refusal for the panel to show, and queues nothing", async () => {
    const api = fakeApi([]);
    api.request = vi.fn(async () => ({
      kind: "refused" as const,
      code: "MODEL_INVALID",
      message: "This revision has errors. Fix them before running it.",
      issues: [
        {
          code: "SF-V001",
          severity: "error" as const,
          targetKind: "table" as const,
          targetId: "t",
          tableId: null,
          message: "Bad.",
        },
      ],
    }));
    const store = createRunStore(api, document);
    await store.getState().start("p-1", null);
    expect(store.getState().run).toBeNull();
    expect(store.getState().refusal).toMatchObject({ code: "MODEL_INVALID" });
    await vi.advanceTimersByTimeAsync(3000);
    expect(api.get).not.toHaveBeenCalled();
  });

  it("loads the script once, on demand", async () => {
    const api = fakeApi([run("succeeded")]);
    const store = createRunStore(api, document);
    await store.getState().start("p-1", null);
    await store.getState().loadScript();
    await store.getState().loadScript();
    expect(api.script).toHaveBeenCalledTimes(1);
    expect(store.getState().script).toBe("BEGIN;\nCOMMIT;\n");
  });
});

describe("statusText", () => {
  it.each([
    [run("queued", { queuePosition: 2 }), "Queued — position 2"],
    [run("queued"), "Queued"],
    [run("running"), "Running…"],
    [run("succeeded"), "Succeeded"],
    [run("failed"), "Failed"],
    [run("timedOut", { limitReached: "30 seconds" }), "Timed out — 30 seconds"],
    [run("cancelled"), "Cancelled"],
  ])("%#", (value, text) => {
    expect(statusText(value)).toBe(text);
  });
});

describe("cancel and history", () => {
  it("cancels the run, shows the answer at once and keeps polling until it is final", async () => {
    const api = fakeApi([run("cancelled")]);
    api.cancel = vi.fn(async () => ({ kind: "ok" as const, run: run("running") }));
    const store = createRunStore(api, document);
    await store.getState().start("p-1", null);
    await store.getState().cancel();
    expect(api.cancel).toHaveBeenCalledWith("p-1", "run-1");
    expect(store.getState().run?.status).toBe("running");
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.getState().run?.status).toBe("cancelled");
    await store.getState().cancel();
    expect(api.cancel).toHaveBeenCalledTimes(1);
  });

  it("loads the project's runs for the History tab", async () => {
    const api = fakeApi([]);
    api.list = vi.fn(async () => ({ kind: "ok" as const, runs: [run("succeeded")] }));
    const store = createRunStore(api, document);
    const loading = store.getState().loadHistory("p-1");
    expect(store.getState().history).toEqual({ kind: "loading" });
    await loading;
    expect(store.getState().history).toMatchObject({ kind: "ok", runs: [{ id: "run-1" }] });
    api.list = vi.fn(async () => ({ kind: "unavailable" as const }));
    await store.getState().loadHistory("p-1");
    expect(store.getState().history).toEqual({ kind: "error" });
  });
});
