/**
 * Folding tall layers after a layered auto-layout (FR-060, FR-062, ADR-0003).
 *
 * ELK's layered algorithm (left to right) puts each layer in one column. With many sibling tables
 * a layer can hold 20+ tables, so a 100-table diagram came out about 3,950 × 12,050 px: too tall
 * for Fit view to show at the 10 % minimum zoom. This step splits tall layers into side-by-side
 * sub-columns, choosing the column height that best fits the canvas shape. It keeps:
 *
 * - the left-to-right order of layers (every table of a layer stays left of the next layer),
 * - the top-to-bottom order within a layer (read the sub-columns left to right),
 * - at least `nodeGap` (48 px) between tables and `layerGap` (96 px) between layers.
 *
 * Small diagrams are left exactly as ELK placed them: folding only happens when it reduces the
 * zoom Fit view needs by at least a quarter. Pure and deterministic.
 */

export interface PlacedBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FoldOptions {
  /** Width ÷ height of the area the diagram should fit, e.g. the canvas. */
  aspectRatio: number;
  /** Space between tables in a column and between sub-columns of a layer (default 48). */
  nodeGap?: number;
  /** Space between layers (default 96). */
  layerGap?: number;
}

/** Folding must cut the zoom Fit view needs by at least this fraction to be worth it. */
const MIN_IMPROVEMENT = 0.25;
/** Number of column heights tried between the tallest table and the tallest layer. */
const CANDIDATES = 48;

/** Splits boxes into layers: groups whose horizontal extents overlap, ordered left to right. */
function layersOf(boxes: readonly PlacedBox[]): PlacedBox[][] {
  const sorted = [...boxes].sort((a, b) => a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : 1));
  const layers: PlacedBox[][] = [];
  let right = -Infinity;
  for (const box of sorted) {
    if (box.x >= right || layers.length === 0) {
      layers.push([box]);
      right = box.x + box.width;
    } else {
      layers.at(-1)!.push(box);
      right = Math.max(right, box.x + box.width);
    }
  }
  return layers.map((layer) => layer.sort((a, b) => a.y - b.y || (a.id < b.id ? -1 : 1)));
}

function extent(boxes: readonly PlacedBox[]) {
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  return {
    left,
    top,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - left,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - top,
  };
}

/** Size of the box with the canvas's shape that contains the diagram (smaller = more zoom). */
const fitSize = (boxes: readonly PlacedBox[], aspectRatio: number) => {
  const { width, height } = extent(boxes);
  return Math.max(width / aspectRatio, height);
};

function fold(
  layers: readonly PlacedBox[][],
  maxHeight: number,
  origin: { left: number; top: number },
  nodeGap: number,
  layerGap: number,
): PlacedBox[] {
  const out: PlacedBox[] = [];
  let x = origin.left;
  for (const layer of layers) {
    let y = origin.top;
    let columnWidth = 0;
    for (const box of layer) {
      const used = y - origin.top;
      if (used > 0 && used + box.height > maxHeight) {
        x += columnWidth + nodeGap;
        y = origin.top;
        columnWidth = 0;
      }
      out.push({ ...box, x, y });
      y += box.height + nodeGap;
      columnWidth = Math.max(columnWidth, box.width);
    }
    x += columnWidth + layerGap;
  }
  return out;
}

/** Returns the boxes with tall layers folded, in the input order; or the input itself. */
export function foldTallLayers(boxes: readonly PlacedBox[], options: FoldOptions): PlacedBox[] {
  if (boxes.length < 2) return [...boxes];
  const nodeGap = options.nodeGap ?? 48;
  const layerGap = options.layerGap ?? 96;
  const aspect =
    options.aspectRatio > 0 && Number.isFinite(options.aspectRatio) ? options.aspectRatio : 1.5;
  const layers = layersOf(boxes);
  const origin = extent(boxes);

  const tallestBox = Math.max(...boxes.map((b) => b.height));
  const tallestLayer = Math.max(
    ...layers.map(
      (layer) => layer.reduce((sum, b) => sum + b.height, 0) + nodeGap * (layer.length - 1),
    ),
  );
  let best: PlacedBox[] | null = null;
  let bestSize = Infinity;
  for (let i = CANDIDATES; i >= 0; i--) {
    const maxHeight = tallestBox + ((tallestLayer - tallestBox) * i) / CANDIDATES;
    const candidate = fold(layers, maxHeight, origin, nodeGap, layerGap);
    const size = fitSize(candidate, aspect);
    if (size < bestSize) {
      best = candidate;
      bestSize = size;
    }
  }

  if (!best || bestSize > fitSize(boxes, aspect) * (1 - MIN_IMPROVEMENT)) return [...boxes];
  const byId = new Map(best.map((b) => [b.id, b]));
  return boxes.map((b) => byId.get(b.id)!);
}
