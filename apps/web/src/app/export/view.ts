/**
 * The canvas's current view for "Current view" (feature 008, research R7): React Flow's viewport
 * transform and the visible canvas size, read from the page when the user exports. Null when no
 * canvas is shown.
 */
export interface CanvasView {
  viewport: { x: number; y: number; zoom: number };
  canvasSize: { width: number; height: number };
}

export function readCanvasView(doc: Document = document): CanvasView | null {
  const root = doc.querySelector<HTMLElement>(".react-flow");
  const viewport = doc.querySelector<HTMLElement>(".react-flow__viewport");
  if (!root || !viewport) return null;
  const view = doc.defaultView;
  const transform = view ? view.getComputedStyle(viewport).transform : "none";
  const m = transform && transform !== "none" ? new DOMMatrixReadOnly(transform) : null;
  return {
    viewport: { x: m?.e ?? 0, y: m?.f ?? 0, zoom: m?.a ?? 1 },
    canvasSize: { width: root.clientWidth, height: root.clientHeight },
  };
}
