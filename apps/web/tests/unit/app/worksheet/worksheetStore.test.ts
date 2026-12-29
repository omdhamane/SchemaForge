/**
 * Feature 018 (US1 – US3; FR-050 – FR-055): the SQL Worksheet store — start on open, run and
 * cancel, refusals with their position, tabs and history kept per project in memory, expiry, and
 * ending the session on close.
 */
import { describe, expect, it, vi } from "vitest";
import type { WorksheetApi, WorksheetSession } from "@/app/worksheet/worksheetApi";
import { createWorksheetStore, failureText, selectActiveTab } from "@/app/worksheet/worksheetStore";
import { resultSummary } from "@/components/worksheet/WorksheetResults";

const session = (extra: Partial<WorksheetSession> = {}): WorksheetSession => ({
  id: "s-1",
  projectId: "p-1",
  revision: 4,
  status: "ready",
  createdAt: "2026-12-25T10:00:00.000Z",
  expiresAt: "2026-12-25T10:15:00.000Z",
  endedAt: null,
  endReason: null,
  tables: [{ name: "users", columns: [{ name: "id", type: "bigint" }] }],
  limits: {
    timeoutMs: 30000,
    maxRows: 10000,
    maxBytes: 5 * 1024 * 1024,
    maxQueryBytes: 102400,
    queriesPerHour: 60,
    concurrentPerUser: 2,
  },
  ...extra,
});

const clock = () => Date.parse("2026-12-25T10:05:00.000Z");

const okResult = {
  queryId: "q-1",
  columns: [{ name: "id", type: "bigint" }],
  rows: [["1"], [null]],
  rowCount: 2,
  truncated: null,
  elapsedMs: 9,
};

function fakeApi(overrides: Partial<WorksheetApi> = {}): WorksheetApi {
  return {
    start: vi.fn(async () => ({ kind: "ok" as const, session: session() })),
    end: vi.fn(async () => undefined),
    run: vi.fn(async () => ({ kind: "ok" as const, result: okResult })),
    cancel: vi.fn(async () => undefined),
    ...overrides,
  };
}

const tab = (store: ReturnType<typeof createWorksheetStore>) => selectActiveTab(store.getState());

let ids = 0;
const make = (api: WorksheetApi) =>
  createWorksheetStore({ api, now: clock, newId: () => `q-${++ids}` });

describe("worksheet store", () => {
  it("opening starts a session; Run sends the SQL with a fresh query ID", async () => {
    const api = fakeApi();
    const store = make(api);
    await store.getState().openWorksheet("p-1");
    expect(store.getState().phase).toBe("ready");
    store.getState().setSql("SELECT id FROM users");
    await store.getState().run();
    expect(api.run).toHaveBeenCalledWith(
      "p-1",
      "s-1",
      expect.stringMatching(/^q-/),
      "SELECT id FROM users",
    );
    expect(tab(store).result?.rowCount).toBe(2);
    expect(tab(store).running).toBeNull();
  });

  it("while a query runs, a second Run does nothing and Cancel sends its ID", async () => {
    let finish: (value: Awaited<ReturnType<WorksheetApi["run"]>>) => void = () => undefined;
    const api = fakeApi({
      run: vi.fn(
        () =>
          new Promise<Awaited<ReturnType<WorksheetApi["run"]>>>((resolve) => (finish = resolve)),
      ),
    });
    const store = make(api);
    await store.getState().openWorksheet("p-1");
    const running = store.getState().run();
    const queryId = tab(store).running;
    expect(queryId).not.toBeNull();
    await store.getState().run();
    expect(api.run).toHaveBeenCalledTimes(1);
    await store.getState().cancel();
    expect(api.cancel).toHaveBeenCalledWith("p-1", "s-1", queryId);
    finish({
      kind: "refused",
      status: 409,
      code: "QUERY_CANCELLED",
      message: "The query was cancelled.",
    });
    await running;
    expect(tab(store).error?.code).toBe("QUERY_CANCELLED");
    expect(tab(store).running).toBeNull();
  });

  it("a refusal keeps its reason and position", async () => {
    const api = fakeApi({
      run: vi.fn(async () => ({
        kind: "refused" as const,
        status: 422,
        code: "QUERY_NOT_ALLOWED",
        message: "Only the session's tables can be read.",
        reason: "catalog",
        position: { offset: 14, line: 1, column: 15 },
      })),
    });
    const store = make(api);
    await store.getState().openWorksheet("p-1");
    await store.getState().run();
    expect(tab(store).error).toEqual({
      code: "QUERY_NOT_ALLOWED",
      message: "Only the session's tables can be read.",
      reason: "catalog",
      position: { offset: 14, line: 1, column: 15 },
    });
    expect(tab(store).result).toBeNull();
  });

  it("a busy refusal says when to try again", async () => {
    const api = fakeApi({
      run: vi.fn(async () => ({
        kind: "refused" as const,
        status: 503,
        code: "WORKSHEET_CAPACITY",
        message: "The sandbox is running as many queries as it can.",
        retryAfterSeconds: 2,
      })),
    });
    const store = make(api);
    await store.getState().openWorksheet("p-1");
    await store.getState().run();
    expect(tab(store).error?.message).toMatch(/Try again in 2 seconds\.$/);
  });

  it("an empty query isn't sent", async () => {
    const api = fakeApi();
    const store = make(api);
    await store.getState().openWorksheet("p-1");
    store.getState().setSql("   \n");
    await store.getState().run();
    expect(api.run).not.toHaveBeenCalled();
    expect(tab(store).error?.message).toBe("Type a query to run.");
  });

  it("keeps the SQL per project for the page's lifetime, across close and reopen (FR-055)", async () => {
    const api = fakeApi();
    const store = make(api);
    await store.getState().openWorksheet("p-1");
    store.getState().setSql("SELECT 42");
    await store.getState().close();
    expect(api.end).toHaveBeenCalledWith("p-1", "s-1");
    await store.getState().openWorksheet("p-2");
    expect(tab(store).sql).toBe("SELECT 1;");
    await store.getState().openWorksheet("p-1");
    expect(tab(store).sql).toBe("SELECT 42");
  });

  it("an ended session can't run; expiry ends it", async () => {
    const api = fakeApi();
    let at = clock();
    const store = createWorksheetStore({ api, now: () => at });
    await store.getState().openWorksheet("p-1");
    at = Date.parse("2026-12-25T10:16:00.000Z");
    store.getState().tick();
    expect(store.getState().phase).toBe("ended");
    expect(store.getState().message).toMatch(/expired/);
    await store.getState().run();
    expect(api.run).not.toHaveBeenCalled();
  });

  it("the session ending under a query ends the worksheet", async () => {
    const api = fakeApi({
      run: vi.fn(async () => ({
        kind: "refused" as const,
        status: 410,
        code: "WORKSHEET_SESSION_ENDED",
        message: "This worksheet session has ended. Start a new one.",
      })),
    });
    const store = make(api);
    await store.getState().openWorksheet("p-1");
    await store.getState().run();
    expect(store.getState().phase).toBe("ended");
  });

  it("closing while starting ends what was started", async () => {
    let resolve: (value: Awaited<ReturnType<WorksheetApi["start"]>>) => void = () => undefined;
    const api = fakeApi({
      start: vi.fn(
        () => new Promise<Awaited<ReturnType<WorksheetApi["start"]>>>((r) => (resolve = r)),
      ),
    });
    const store = make(api);
    const opening = store.getState().openWorksheet("p-1");
    await store.getState().close();
    resolve({ kind: "ok", session: session() });
    await opening;
    expect(api.end).toHaveBeenCalledWith("p-1", "s-1");
    expect(store.getState().phase).toBe("idle");
  });

  it("runs a target (selection or statement) and keeps where it began", async () => {
    const api = fakeApi();
    const store = make(api);
    await store.getState().openWorksheet("p-1");
    store.getState().setSql("SELECT 1;\nSELECT id FROM users;");
    await store.getState().run({ sql: "SELECT id FROM users", from: 10 });
    expect(api.run).toHaveBeenLastCalledWith(
      "p-1",
      "s-1",
      expect.any(String),
      "SELECT id FROM users",
    );
    expect(tab(store).runFrom).toBe(10);
  });

  it("records each query in the history, newest first, with its outcome", async () => {
    const api = fakeApi({
      run: vi
        .fn<WorksheetApi["run"]>()
        .mockResolvedValueOnce({ kind: "ok", result: okResult })
        .mockResolvedValueOnce({
          kind: "refused",
          status: 422,
          code: "SQL_SYNTAX",
          message: "Syntax error.",
        }),
    });
    const store = make(api);
    await store.getState().openWorksheet("p-1");
    await store.getState().run({ sql: "SELECT 1", from: 0 });
    await store.getState().run({ sql: "SELEC", from: 0 });
    const [last, first] = store.getState().history;
    expect(first).toMatchObject({
      sql: "SELECT 1",
      status: "succeeded",
      rowCount: 2,
      elapsedMs: 9,
    });
    expect(last).toMatchObject({ sql: "SELEC", status: "failed", error: { code: "SQL_SYNTAX" } });
    expect(tab(store).lastQueryId).toBe(last?.queryId);
  });

  it("tabs: new, rename, select and close; each keeps its own SQL and result", async () => {
    const api = fakeApi();
    const store = make(api);
    await store.getState().openWorksheet("p-1");
    const first = store.getState().activeTabId;
    await store.getState().run();
    const second = store.getState().newTab("SELECT 2");
    expect(tab(store)).toMatchObject({
      id: second,
      name: "Worksheet 2",
      sql: "SELECT 2",
      result: null,
    });
    store.getState().renameTab(second, "  Totals  ");
    expect(tab(store).name).toBe("Totals");
    store.getState().renameTab(second, "   ");
    expect(tab(store).name).toBe("Totals");
    store.getState().selectTab(first);
    expect(tab(store).result?.rowCount).toBe(2);
    store.getState().closeTab(first);
    expect(store.getState().tabs.map((t) => t.id)).toEqual([second]);
    expect(store.getState().activeTabId).toBe(second);
    store.getState().closeTab(second);
    expect(store.getState().tabs).toHaveLength(1);
    expect(tab(store).sql).toBe("SELECT 1;");
  });

  it("keeps the tabs and history per project across close and reopen (FR-055)", async () => {
    const api = fakeApi();
    const store = make(api);
    await store.getState().openWorksheet("p-1");
    store.getState().newTab("SELECT 3");
    await store.getState().run();
    await store.getState().close();
    expect(store.getState().tabs).toHaveLength(1);
    await store.getState().openWorksheet("p-1");
    expect(store.getState().tabs.map((t) => t.name)).toEqual(["Worksheet 1", "Worksheet 2"]);
    expect(tab(store).sql).toBe("SELECT 3");
    expect(tab(store).result).toBeNull();
    expect(store.getState().history).toHaveLength(1);
  });

  it("failures read as sentences", () => {
    expect(failureText({ kind: "signedOut" })).toMatch(/Sign in again/);
    expect(
      failureText({
        kind: "refused",
        status: 429,
        code: "WORKSHEET_SESSION_QUOTA",
        message: "Wait.",
      }),
    ).toBe("Wait.");
  });

  it("the summary names truncation", () => {
    expect(resultSummary({ ...okResult, truncated: "rows" }, 10000, 5 * 1024 * 1024)).toBe(
      "2 rows · 9 ms. Only the first 10,000 rows are shown.",
    );
    expect(resultSummary({ ...okResult, truncated: "bytes" }, 10000, 5 * 1024 * 1024)).toMatch(
      /cut off at 5 MB/,
    );
  });
});
