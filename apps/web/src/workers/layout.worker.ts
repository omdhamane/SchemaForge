/// <reference lib="webworker" />
/**
 * Auto-layout worker (research R7). Runs elkjs off the UI thread.
 *
 * Phase 1 (T012) uses it only to prove that elkjs runs under the production CSP without `eval`.
 * T089 extends it with the `layered` algorithm options, measured node sizes, and grid snapping.
 */
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkNode } from "elkjs/lib/elk-api";

const elk = new ELK();

self.onmessage = async (event: MessageEvent<ElkNode>) => {
  try {
    const result = await elk.layout(event.data);
    self.postMessage({ ok: true, result });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
