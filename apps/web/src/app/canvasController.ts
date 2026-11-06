/**
 * Bridge from commands to the canvas (T090, T091). React Flow's instance lives inside React; the
 * mounted canvas registers a controller here so registered commands (zoom, pan, fit, auto-layout)
 * and Modeling Tools buttons can drive it. Null while no canvas is mounted.
 */
export interface CanvasController {
  zoomIn(): void;
  zoomOut(): void;
  /** Back to 100 %. */
  zoomReset(): void;
  /** Show every table (FR-060). */
  fitView(): void;
  /** Pan the view by screen pixels. */
  panBy(dx: number, dy: number): void;
  /** Run auto-layout and apply it as one change (FR-062). */
  autoLayout(): Promise<void>;
}

let current: CanvasController | null = null;

export function setCanvasController(controller: CanvasController | null): void {
  current = controller;
}

export function getCanvasController(): CanvasController | null {
  return current;
}
