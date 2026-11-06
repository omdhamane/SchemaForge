/** T086 — auto-layout client with a stubbed worker (FR-062, SC-005, Edge Cases). */
import { describe, expect, it, vi } from "vitest";
import { createLayoutClient, type LayoutWorkerLike } from "@/app/layoutClient";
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
