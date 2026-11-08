/**
 * Auto-layout client (T089, FR-062, SC-005, research R7). Builds an ELK graph from the model —
 * one node per table (measured size, else estimated) and one edge per foreign key, without
 * self-references — runs the `layered` algorithm left-to-right in a Web Worker, and returns grid-
 * snapped positions. Tall layers are then folded into side-by-side columns to suit the canvas
 * shape (`foldTallLayers`, ADR-0003), so Fit view can show every table. Spacing (≥ 48 px) is
 * larger than the 16 px snap, so snapping cannot create overlaps. An empty model or a single table
 * needs no layout.
 *
 * Failures (T091a): a worker that fails to load, crashes, or sends an unreadable message rejects
 * every pending request and is replaced on the next request; a request that takes longer than the
 * timeout (10 s) is rejected and the worker terminated. `applyAutoLayout` discards a result when
 * the model changed while layout was running, so stale positions never overlap new tables.
 */
import { estimateTableSize, snap } from "@/domain/layout/placement";
import { autoLayoutApply } from "@/domain/commands/layoutCommands";
import { foldTallLayers, type PlacedBox } from "@/domain/layout/fold";
import type { Model, TablePosition } from "@/domain/model";
import type { EditorStore } from "./store";

/** The parts of a Worker the client uses (lets tests supply a fake). */
export interface LayoutWorkerLike {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror?: ((event: ErrorEvent) => void) | null;
  onmessageerror?: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

export interface LayoutRequestOptions {
  /**
   * Width ÷ height of the canvas. Tall layers are folded into columns so the diagram suits this
   * shape and Fit view can show every table (ADR-0003). Default 1.5.
   */
  aspectRatio?: number;
}

export interface LayoutClient {
  /** Positions for every table, keyed by table ID; `{}` when there is nothing to arrange. */
  layout(
    model: Model,
    sizes?: ReadonlyMap<string, { width: number; height: number }>,
    options?: LayoutRequestOptions,
  ): Promise<Record<string, TablePosition>>;
  dispose(): void;
}

export interface LayoutClientOptions {
  /** Milliseconds before a request is abandoned (default 10 s). */
  timeoutMs?: number;
}

export const LAYOUT_TIMEOUT_MS = 10_000;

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

export function createLayoutClient(
  createWorker: () => LayoutWorkerLike,
  options: LayoutClientOptions = {},
): LayoutClient {
  const timeoutMs = options.timeoutMs ?? LAYOUT_TIMEOUT_MS;
  let worker: LayoutWorkerLike | null = null;
  let nextId = 1;
  const pending = new Map<
    number,
    {
      resolve(result: ElkResult): void;
      reject(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  const settle = (requestId: number) => {
    const request = pending.get(requestId);
    if (!request) return undefined;
    pending.delete(requestId);
    clearTimeout(request.timer);
    return request;
  };

  /** Terminate the worker and reject everything in flight; the next request starts a new one. */
  const fail = (message: string) => {
    const dead = worker;
    worker = null;
    if (dead) {
      dead.onmessage = null;
      dead.onerror = null;
      dead.onmessageerror = null;
      dead.terminate();
    }
    for (const id of [...pending.keys()]) settle(id)?.reject(new Error(message));
  };

  const ensureWorker = (): LayoutWorkerLike => {
    if (worker) return worker;
    const created = createWorker();
    worker = created;
    created.onmessage = (event: MessageEvent) => {
      const reply = event.data as Reply;
      const request = settle(reply.requestId);
      if (!request) return;
      if (reply.ok) request.resolve(reply.result);
      else request.reject(new Error(reply.error));
    };
    created.onerror = (event: ErrorEvent) => {
      event.preventDefault?.();
      fail("The auto-layout worker stopped unexpectedly.");
    };
    created.onmessageerror = () => fail("The auto-layout worker sent an unreadable reply.");
    return created;
  };

  return {
    async layout(model, sizes, options) {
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
      const startedAt = performance.now();
      const result = await new Promise<ElkResult>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (pending.has(requestId)) fail(`Auto-layout timed out after ${timeoutMs} ms.`);
        }, timeoutMs);
        pending.set(requestId, { resolve, reject, timer });
        try {
          ensureWorker().postMessage({ requestId, graph });
        } catch (error) {
          settle(requestId);
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
      // Profiling aid (T101): visible in DevTools and read by the perf suite.
      performance.measure("schemaforge:auto-layout:worker", { start: startedAt });
      const sizeOf = new Map(graph.children.map((c) => [c.id, c]));
      const placed: PlacedBox[] = (result.children ?? [])
        .filter((child) => tableIds.has(child.id))
        .map((child) => ({
          id: child.id,
          x: ORIGIN.x + (child.x ?? 0),
          y: ORIGIN.y + (child.y ?? 0),
          width: sizeOf.get(child.id)!.width,
          height: sizeOf.get(child.id)!.height,
        }));
      const positions: Record<string, TablePosition> = {};
      for (const box of foldTallLayers(placed, { aspectRatio: options?.aspectRatio ?? 1.5 })) {
        positions[box.id] = { x: snap(box.x), y: snap(box.y) };
      }
      return positions;
    },

    dispose() {
      fail("Layout client disposed");
    },
  };
}

export type AutoLayoutOutcome = "applied" | "stale";

/**
 * Lay out the current model and apply the result as one change (FR-062). Returns "stale" — and
 * changes nothing — when the model changed while the worker was running. Rejects, with the model
 * unchanged, when layout fails.
 */
export async function applyAutoLayout(
  editor: EditorStore,
  client: LayoutClient,
  sizes?: ReadonlyMap<string, { width: number; height: number }>,
  options?: LayoutRequestOptions,
): Promise<AutoLayoutOutcome> {
  const model = editor.getState().model;
  const positions = await client.layout(model, sizes, options);
  if (editor.getState().model !== model) return "stale";
  editor.getState().dispatch(autoLayoutApply(positions));
  return "applied";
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
