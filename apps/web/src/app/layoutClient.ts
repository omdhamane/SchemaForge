/**
 * Auto-layout client (T089, FR-062, SC-005, research R7). Builds an ELK graph from the model —
 * one node per table (measured size, else estimated) and one edge per foreign key, without
 * self-references — runs the `layered` algorithm left-to-right in a Web Worker, and returns grid-
 * snapped positions. Spacing (≥ 48 px) is larger than the 16 px snap, so snapping cannot create
 * overlaps. An empty model or a single table needs no layout.
 */
import { estimateTableSize, snap } from "@/domain/layout/placement";
import type { Model, TablePosition } from "@/domain/model";

/** The parts of a Worker the client uses (lets tests supply a fake). */
export interface LayoutWorkerLike {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

export interface LayoutClient {
  /** Positions for every table, keyed by table ID; `{}` when there is nothing to arrange. */
  layout(
    model: Model,
    sizes?: ReadonlyMap<string, { width: number; height: number }>,
  ): Promise<Record<string, TablePosition>>;
  dispose(): void;
}

/** Top-left of the arranged diagram, matching the initial placement origin. */
const ORIGIN = { x: 96, y: 64 };

export const LAYOUT_OPTIONS = {
  "elk.algorithm": "layered",
  "elk.direction": "RIGHT",
  "elk.spacing.nodeNode": "48",
  "elk.layered.spacing.nodeNodeBetweenLayers": "96",
  "elk.spacing.componentComponent": "96",
  "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
} as const;

interface ElkResult {
  children?: Array<{ id: string; x?: number; y?: number }>;
}
type Reply =
  | { requestId: number; ok: true; result: ElkResult }
  | { requestId: number; ok: false; error: string };

export function createLayoutClient(createWorker: () => LayoutWorkerLike): LayoutClient {
  let worker: LayoutWorkerLike | null = null;
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve(result: ElkResult): void; reject(error: Error): void }
  >();

  const ensureWorker = (): LayoutWorkerLike => {
    if (worker) return worker;
    worker = createWorker();
    worker.onmessage = (event: MessageEvent) => {
      const reply = event.data as Reply;
      const request = pending.get(reply.requestId);
      if (!request) return;
      pending.delete(reply.requestId);
      if (reply.ok) request.resolve(reply.result);
      else request.reject(new Error(reply.error));
    };
    return worker;
  };

  return {
    async layout(model, sizes) {
      const tables = model.schema.tables;
      if (tables.length < 2) return {};
      const tableIds = new Set(tables.map((t) => t.id));
      const graph = {
        id: "root",
        layoutOptions: { ...LAYOUT_OPTIONS },
        children: tables.map((table) => ({
          id: table.id,
          ...(sizes?.get(table.id) ?? estimateTableSize(table)),
        })),
        edges: model.schema.foreignKeys
          .filter(
            (fk) =>
              fk.childTableId !== fk.parentTableId &&
              tableIds.has(fk.childTableId) &&
              tableIds.has(fk.parentTableId),
          )
          .map((fk) => ({ id: fk.id, sources: [fk.childTableId], targets: [fk.parentTableId] })),
      };
      const requestId = nextId++;
      const result = await new Promise<ElkResult>((resolve, reject) => {
        pending.set(requestId, { resolve, reject });
        ensureWorker().postMessage({ requestId, graph });
      });
      const positions: Record<string, TablePosition> = {};
      for (const child of result.children ?? []) {
        if (!tableIds.has(child.id)) continue;
        positions[child.id] = {
          x: snap(ORIGIN.x + (child.x ?? 0)),
          y: snap(ORIGIN.y + (child.y ?? 0)),
        };
      }
      return positions;
    },

    dispose() {
      worker?.terminate();
      worker = null;
      for (const request of pending.values()) request.reject(new Error("Layout client disposed"));
      pending.clear();
    },
  };
}

/** The app's layout client, backed by the real elk worker. */
export function createWorkerLayoutClient(): LayoutClient {
  return createLayoutClient(
    () =>
      new Worker(new URL("../workers/layout.worker.ts", import.meta.url), {
        type: "module",
      }) as LayoutWorkerLike,
  );
}
