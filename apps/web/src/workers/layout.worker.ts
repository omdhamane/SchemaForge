/// <reference lib="webworker" />
/**
 * Auto-layout worker (T089, research R7, SC-005). Runs elkjs off the UI thread.
 *
 * Messages: `{ requestId, graph }` → `{ requestId, ok: true, result }` or
 * `{ requestId, ok: false, error }`. A bare ELK graph (no `requestId`) is also accepted; the CSP
 * probe (probes.ts) uses that form.
 */
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkNode } from "elkjs/lib/elk-api";

const elk = new ELK();

type Request = { requestId: number; graph: ElkNode } | ElkNode;

self.onmessage = async (event: MessageEvent<Request>) => {
  const data = event.data;
  const { requestId, graph } =
    "graph" in data && "requestId" in data
      ? (data as { requestId: number; graph: ElkNode })
      : { requestId: undefined, graph: data as ElkNode };
  try {
    const result = await elk.layout(graph);
    self.postMessage({ requestId, ok: true, result });
  } catch (error) {
    self.postMessage({
      requestId,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
