/**
 * Runtime probes used by e2e smoke tests (T012, apps/web/tests/e2e/csp.spec.ts).
 *
 * `?probe=elk` lays out a two-node graph in the elk worker and publishes the outcome on
 * `document.body.dataset.probe` ("pending" → "ok" | "error") so Playwright can confirm that elkjs
 * runs in its worker under the production Content-Security-Policy (no `eval`).
 * Without the query parameter this module does nothing.
 */
export async function runProbeFromUrl(search: string): Promise<void> {
  const probe = new URLSearchParams(search).get("probe");
  if (probe !== "elk") return;

  document.body.dataset.probe = "pending";
  try {
    const worker = new Worker(new URL("./workers/layout.worker.ts", import.meta.url), {
      type: "module",
    });
    const outcome = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      worker.onmessage = (event: MessageEvent<{ ok: boolean; error?: string }>) =>
        resolve(event.data);
      worker.onerror = (event) => resolve({ ok: false, error: event.message || "worker error" });
      worker.postMessage({
        id: "root",
        layoutOptions: { "elk.algorithm": "layered" },
        children: [
          { id: "a", width: 100, height: 60 },
          { id: "b", width: 100, height: 60 },
        ],
        edges: [{ id: "e1", sources: ["a"], targets: ["b"] }],
      });
    });
    worker.terminate();
    document.body.dataset.probe = outcome.ok ? "ok" : "error";
    if (!outcome.ok) document.body.dataset.probeError = outcome.error ?? "unknown";
  } catch (error) {
    document.body.dataset.probe = "error";
    document.body.dataset.probeError = error instanceof Error ? error.message : String(error);
  }
}
