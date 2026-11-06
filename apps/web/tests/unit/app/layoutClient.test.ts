/** T086 — auto-layout client with a stubbed worker (FR-062, SC-005, Edge Cases). */
import { describe, expect, it, vi } from "vitest";
import { applyAutoLayout, createLayoutClient, type LayoutWorkerLike } from "@/app/layoutClient";
import { createEditorStore } from "@/app/store";
import { createDefaultValidationEngine } from "@/domain/validation/rules";
import { addColumn } from "@/domain/commands/columnCommands";
import { createForeignKey } from "@/domain/commands/fkCommands";
import { setPrimaryKey } from "@/domain/commands/keyCommands";
import { createTable } from "@/domain/commands/tableCommands";
import { estimateTableSize } from "@/domain/layout/placement";
import { emptyModel, type Model } from "@/domain/model";
import { applyOk, testContext } from "../../support/domain";

type Graph = {
  id: string;
  layoutOptions: Record<string, string>;
  children: Array<{ id: string; width: number; height: number }>;
  edges: Array<{ id: string; sources: string[]; targets: string[] }>;
};

/** A fake worker that lays nodes out in a row with fractional coordinates, like ELK might. */
function fakeWorker(spacing = 60) {
  const posted: Graph[] = [];
  const worker: LayoutWorkerLike & { posted: Graph[] } = {
    posted,
    onmessage: null,
    postMessage(message: { requestId: number; graph: Graph }) {
      posted.push(message.graph);
      let x = 12.3;
      const children = message.graph.children.map((child) => {
        const placed = { ...child, x, y: 7.7 };
        x += child.width + spacing;
        return placed;
      });
      queueMicrotask(() =>
        worker.onmessage?.({
          data: { requestId: message.requestId, ok: true, result: { ...message.graph, children } },
        } as MessageEvent),
      );
    },
    terminate: vi.fn(),
  };
  return worker;
}

const ctx = testContext();

function tables(n: number, withFk = false): Model {
  let m = emptyModel();
  for (let i = 0; i < n; i++) {
    m = applyOk(m, createTable({ name: `t${i}` }), ctx);
    const id = m.schema.tables.at(-1)!.id;
    m = applyOk(m, addColumn(id, { name: "id", dataType: "bigint" }), ctx);
    m = applyOk(m, setPrimaryKey(id, [m.schema.tables.at(-1)!.columns[0]!.id]), ctx);
  }
  if (withFk && n >= 2) {
    const [a, b] = m.schema.tables;
    m = applyOk(m, addColumn(b!.id, { name: "a_id", dataType: "bigint" }), ctx);
    const child = m.schema.tables[1]!;
    m = applyOk(
      m,
      createForeignKey({
        childTableId: child.id,
        childColumnIds: [child.columns[1]!.id],
        parentTableId: a!.id,
        parentColumnIds: [a!.columns[0]!.id],
      }),
      ctx,
    );
    m = applyOk(
      m,
      createForeignKey({
        childTableId: a!.id,
        childColumnIds: [a!.columns[0]!.id],
        parentTableId: a!.id,
        parentColumnIds: [a!.columns[0]!.id],
      }),
      ctx,
    );
  }
  return m;
}

describe("layout client", () => {
  it("sends a layered, left-to-right graph with node sizes, spacing ≥ 48 px, and FK edges (no self-loops)", async () => {
    const worker = fakeWorker();
    const client = createLayoutClient(() => worker);
    const m = tables(3, true);
    const sizes = new Map([[m.schema.tables[0]!.id, { width: 300, height: 120 }]]);
    await client.layout(m, sizes);
    const graph = worker.posted[0]!;
    expect(graph.layoutOptions["elk.algorithm"]).toBe("layered");
    expect(graph.layoutOptions["elk.direction"]).toBe("RIGHT");
    expect(Number(graph.layoutOptions["elk.spacing.nodeNode"])).toBeGreaterThanOrEqual(48);
    expect(
      Number(graph.layoutOptions["elk.layered.spacing.nodeNodeBetweenLayers"]),
    ).toBeGreaterThanOrEqual(48);
    expect(graph.children[0]).toMatchObject({ width: 300, height: 120 }); // measured size wins
    expect(graph.children[1]).toMatchObject(estimateTableSize(m.schema.tables[1]!)); // fallback
    expect(graph.edges).toEqual([
      {
        id: m.schema.foreignKeys[0]!.id,
        sources: [m.schema.tables[1]!.id],
        targets: [m.schema.tables[0]!.id],
      },
    ]);
  });

  it("returns snapped positions with no overlapping tables", async () => {
    const client = createLayoutClient(() => fakeWorker(48));
    const m = tables(6);
    const positions = await client.layout(m);
    const rects = m.schema.tables.map((t) => {
      const p = positions[t.id]!;
      expect([p.x % 16, p.y % 16]).toEqual([0, 0]);
      return { ...p, ...estimateTableSize(t) };
    });
    const overlap = rects.some((a, i) =>
      rects.some(
        (b, j) =>
          i < j &&
          a.x < b.x + b.width &&
          b.x < a.x + a.width &&
          a.y < b.y + b.height &&
          b.y < a.y + a.height,
      ),
    );
    expect(overlap).toBe(false);
  });

  it("is a no-op for an empty model or a single table (the worker is not called)", async () => {
    const worker = fakeWorker();
    const factory = vi.fn(() => worker);
    const client = createLayoutClient(factory);
    expect(await client.layout(emptyModel())).toEqual({});
    expect(await client.layout(tables(1))).toEqual({});
    expect(worker.posted).toHaveLength(0);
  });

  it("rejects when the worker reports an error", async () => {
    const worker: LayoutWorkerLike = {
      onmessage: null,
      postMessage(message: { requestId: number }) {
        queueMicrotask(() =>
          worker.onmessage?.({
            data: { requestId: message.requestId, ok: false, error: "boom" },
          } as MessageEvent),
        );
      },
      terminate: () => {},
    };
    await expect(createLayoutClient(() => worker).layout(tables(2))).rejects.toThrow(/boom/);
  });

  it("matches replies to requests and reuses one worker", async () => {
    const worker = fakeWorker();
    const factory = vi.fn(() => worker);
    const client = createLayoutClient(factory);
    const [first, second] = await Promise.all([client.layout(tables(2)), client.layout(tables(3))]);
    expect(Object.keys(first)).toHaveLength(2);
    expect(Object.keys(second)).toHaveLength(3);
    expect(factory).toHaveBeenCalledTimes(1);
    client.dispose();
    expect(worker.terminate).toHaveBeenCalled();
  });
});

/** A worker that never replies; tests drive its error handlers directly. */
function silentWorker() {
  const worker: LayoutWorkerLike & { posted: unknown[] } = {
    posted: [],
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message: unknown) {
      worker.posted.push(message);
    },
    terminate: vi.fn(),
  };
  return worker;
}

function editorWith(model: Model) {
  const editor = createEditorStore({
    ids: testContext().ids,
    engine: createDefaultValidationEngine(),
  });
  editor.getState().load(model);
  return editor;
}

describe("layout client failures (T091a)", () => {
  it("rejects every pending request when the worker crashes, and starts a fresh worker next time", async () => {
    const first = silentWorker();
    const second = fakeWorker();
    const factory = vi
      .fn<() => LayoutWorkerLike>()
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second);
    const client = createLayoutClient(factory);
    const a = client.layout(tables(2));
    const b = client.layout(tables(3));
    first.onerror?.(new Event("error") as ErrorEvent);
    await expect(a).rejects.toThrow(/auto-layout/i);
    await expect(b).rejects.toThrow(/auto-layout/i);
    expect(first.terminate).toHaveBeenCalled();
    expect(Object.keys(await client.layout(tables(2)))).toHaveLength(2);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it("rejects on an unreadable message (onmessageerror)", async () => {
    const worker = silentWorker();
    const client = createLayoutClient(() => worker);
    const pending = client.layout(tables(2));
    worker.onmessageerror?.(new MessageEvent("messageerror"));
    await expect(pending).rejects.toThrow(/auto-layout/i);
    expect(worker.terminate).toHaveBeenCalled();
  });

  it("times out (10 s by default, configurable) and terminates the worker", async () => {
    vi.useFakeTimers();
    try {
      const worker = silentWorker();
      const client = createLayoutClient(() => worker);
      const pending = client.layout(tables(2));
      const settled = expect(pending).rejects.toThrow(/timed out/i);
      await vi.advanceTimersByTimeAsync(9_999);
      expect(worker.terminate).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await settled;
      expect(worker.terminate).toHaveBeenCalled();

      const quick = silentWorker();
      const short = createLayoutClient(() => quick, { timeoutMs: 50 });
      const p = short.layout(tables(2));
      const s = expect(p).rejects.toThrow(/timed out/i);
      await vi.advanceTimersByTimeAsync(50);
      await s;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("applyAutoLayout (T091a)", () => {
  it("applies the positions as one change when the model did not change meanwhile", async () => {
    const editor = editorWith(tables(3));
    const before = editor.getState().revision;
    const outcome = await applyAutoLayout(
      editor,
      createLayoutClient(() => fakeWorker()),
    );
    expect(outcome).toBe("applied");
    expect(editor.getState().revision).toBe(before + 1);
  });

  it("leaves the model unchanged when the worker crashes", async () => {
    const editor = editorWith(tables(3));
    const model = editor.getState().model;
    const worker = silentWorker();
    const run = applyAutoLayout(
      editor,
      createLayoutClient(() => worker),
    );
    worker.onerror?.(new Event("error") as ErrorEvent);
    await expect(run).rejects.toThrow();
    expect(editor.getState().model).toBe(model);
  });

  it("leaves the model unchanged on timeout", async () => {
    vi.useFakeTimers();
    try {
      const editor = editorWith(tables(3));
      const model = editor.getState().model;
      const run = applyAutoLayout(
        editor,
        createLayoutClient(() => silentWorker(), { timeoutMs: 100 }),
      );
      const settled = expect(run).rejects.toThrow(/timed out/i);
      await vi.advanceTimersByTimeAsync(100);
      await settled;
      expect(editor.getState().model).toBe(model);
    } finally {
      vi.useRealTimers();
    }
  });

  it("discards a stale result when the model changed while layout was running", async () => {
    const editor = editorWith(tables(3));
    const worker = silentWorker();
    const run = applyAutoLayout(
      editor,
      createLayoutClient(() => worker),
    );
    editor.getState().dispatch(createTable({ name: "added_meanwhile" }));
    const changed = editor.getState().model;
    const { requestId, graph } = worker.posted[0] as { requestId: number; graph: Graph };
    worker.onmessage?.({
      data: {
        requestId,
        ok: true,
        result: { ...graph, children: graph.children.map((c, i) => ({ ...c, x: i * 500, y: 0 })) },
      },
    } as MessageEvent);
    expect(await run).toBe("stale");
    expect(editor.getState().model).toBe(changed);
  });
});

describe("folding tall layers (FR-060, ADR-0003)", () => {
  /** A worker that puts every table in one tall layer, as ELK does for many sibling tables. */
  function oneColumnWorker() {
    const worker: LayoutWorkerLike = {
      onmessage: null,
      postMessage(message: { requestId: number; graph: Graph }) {
        let y = 0;
        const children = message.graph.children.map((child) => {
          const placed = { ...child, x: 0, y };
          y += child.height + 48;
          return placed;
        });
        queueMicrotask(() =>
          worker.onmessage?.({
            data: {
              requestId: message.requestId,
              ok: true,
              result: { ...message.graph, children },
            },
          } as MessageEvent),
        );
      },
      terminate: () => {},
    };
    return worker;
  }

  it("splits a tall layer into columns that suit the canvas shape, without overlaps", async () => {
    const m = tables(30);
    const positions = await createLayoutClient(() => oneColumnWorker()).layout(m, undefined, {
      aspectRatio: 1.25,
    });
    const rects = m.schema.tables.map((t) => ({ ...positions[t.id]!, ...estimateTableSize(t) }));
    const columns = new Set(rects.map((r) => r.x));
    expect(columns.size).toBeGreaterThan(3);
    const width = Math.max(...rects.map((r) => r.x + r.width)) - Math.min(...rects.map((r) => r.x));
    const height =
      Math.max(...rects.map((r) => r.y + r.height)) - Math.min(...rects.map((r) => r.y));
    expect(height / width).toBeLessThan(1.5);
    for (const r of rects) expect([r.x % 16, r.y % 16]).toEqual([0, 0]);
    const overlap = rects.some((a, i) =>
      rects.some(
        (b, j) =>
          i < j &&
          a.x < b.x + b.width &&
          b.x < a.x + a.width &&
          a.y < b.y + b.height &&
          b.y < a.y + a.height,
      ),
    );
    expect(overlap).toBe(false);
  });

  it("leaves a small layout as ELK placed it", async () => {
    const m = tables(3);
    const positions = await createLayoutClient(() => fakeWorker()).layout(m, undefined, {
      aspectRatio: 1.5,
    });
    expect(new Set(Object.values(positions).map((p) => p.y)).size).toBe(1); // still one row
  });
});
