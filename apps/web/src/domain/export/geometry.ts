/**
 * Canvas geometry shared by the table cards, the relationship edges and the diagram export
 * (feature 008, research R3). The export draws from these numbers instead of reading the page, so
 * tables outside the viewport (which the canvas doesn't render) are exact too.
 *
 * Measured from the running editor (2026-12-02) and pinned by e2e (`ui-export.spec.ts` compares a
 * rendered table's box and every rendered edge path with the export):
 * - card: `w-64` (256 px), 1 px border (`border-card-border`), radius 12 (`rounded-card`);
 * - header: `px-3 py-2 text-sm font-semibold` (14/20 px) = 36 px; the menu button takes 28 px
 *   (`size-6 mr-1`) on the right;
 * - column row: `px-3 py-1 text-xs` (12/16 px) = 24 px, then a 1 px divider (`divide-y`) except
 *   after the last row; items: a 16 px icon slot, gaps of 8 (`gap-2`), badges 4 apart (`gap-1`)
 *   with 4 px side padding (`px-1`), 16 px high, radius 4;
 * - "No columns": `px-3 py-2 text-xs` = 32 px;
 * - connection points: React Flow's 12 px handles sit on the card's left and right borders, so an
 *   edge starts 6 px right of the child card and ends 6 px left of the parent card, at mid-height.
 */
import { getBezierPath, Position } from "@xyflow/react";

export const CARD = {
  width: 256,
  border: 1,
  radius: 12,
  headerHeight: 36,
  /** Room for the header's menu button (`size-6 mr-1`). */
  headerMenu: 28,
  rowHeight: 24,
  divider: 1,
  emptyHeight: 32,
  paddingX: 12,
  gap: 8,
  iconSlot: 16,
  iconSize: 14,
  badgeGap: 4,
  badgePaddingX: 4,
  badgeHeight: 16,
  badgeRadius: 4,
  handleOffset: 6,
} as const;

/** The rendered size of a table card with `columnCount` columns (no validation badge). */
export function tableSize(columnCount: number): { width: number; height: number } {
  const body =
    columnCount === 0
      ? CARD.emptyHeight
      : columnCount * CARD.rowHeight + (columnCount - 1) * CARD.divider;
  return { width: CARD.width, height: 2 * CARD.border + CARD.headerHeight + body };
}

/** Top of column row `index` relative to the card's top edge. */
export function rowTop(index: number): number {
  return CARD.border + CARD.headerHeight + index * (CARD.rowHeight + CARD.divider);
}

export interface Point {
  x: number;
  y: number;
}

/** Where relationships leave (source, right) and enter (target, left) a card at `position`. */
export function handlePoints(
  position: Point,
  size: { width: number; height: number },
): { source: Point; target: Point } {
  const y = position.y + size.height / 2;
  return {
    source: { x: position.x + size.width + CARD.handleOffset, y },
    target: { x: position.x - CARD.handleOffset, y },
  };
}

/** Distance between parallel relationships of the same two tables. */
export const PARALLEL_GAP = 18;

export interface EdgeEnds {
  source: Point;
  target: Point;
  /** The relationship references its own table. */
  selfReference: boolean;
  parallelIndex: number;
  parallelCount: number;
}

/**
 * The SVG path of a relationship, as drawn on the canvas: a bezier from the child's right side to
 * the parent's left side, offset for parallel relationships, or a loop over the table for a
 * self-reference. Always "M x y C x y, x y, x y"-shaped (8 numbers), so renderers can read the
 * end tangents from it.
 */
export function edgePath({
  source,
  target,
  selfReference,
  parallelIndex,
  parallelCount,
}: EdgeEnds): string {
  const offset = (parallelIndex - (parallelCount - 1) / 2) * PARALLEL_GAP;
  if (selfReference) {
    const lift = 90 + Math.abs(offset) * 2;
    return `M ${source.x} ${source.y + offset} C ${source.x + 90} ${source.y - lift}, ${target.x - 90} ${target.y - lift}, ${target.x} ${target.y + offset}`;
  }
  const [path] = getBezierPath({
    sourceX: source.x,
    sourceY: source.y + offset,
    sourcePosition: Position.Right,
    targetX: target.x,
    targetY: target.y + offset,
    targetPosition: Position.Left,
  });
  return path;
}

/** The 8 numbers of a path from `edgePath`: start, two control points, end. */
export function cubicPoints(path: string): [Point, Point, Point, Point] {
  const n = (path.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? []).map(Number);
  if (n.length !== 8) throw new Error(`Unexpected relationship path: ${path}`);
  return [
    { x: n[0]!, y: n[1]! },
    { x: n[2]!, y: n[3]! },
    { x: n[4]!, y: n[5]! },
    { x: n[6]!, y: n[7]! },
  ];
}

/** Tight bounds of a cubic bezier (sampled; the markers add at most 22 units around the ends). */
export function cubicBounds(points: [Point, Point, Point, Point]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  const [p0, p1, p2, p3] = points;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i <= 64; i++) {
    const t = i / 64;
    const u = 1 - t;
    const x = u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x;
    const y = u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Crow's-foot markers (viewBox 0 0 22 22, reference point 20,11, user-space units): the same
 * shapes as the canvas's `<marker>` definitions. The marker's +x axis points into the table.
 */
export const MARKERS = {
  many: { paths: ["M0 11 L20 11 M8 11 L20 3 M8 11 L20 19"], circle: null },
  one: { paths: ["M0 11 L20 11 M14 3 L14 19"], circle: null },
  mandatory: { paths: ["M0 11 L20 11 M10 3 L10 19 M15 3 L15 19"], circle: null },
  optional: {
    paths: ["M0 11 L5 11 M14 11 L20 11 M17 3 L17 19"],
    circle: { cx: 9.5, cy: 11, r: 4 },
  },
} as const;

export type MarkerKind = keyof typeof MARKERS;

export const MARKER_BOX = { size: 22, refX: 20, refY: 11 } as const;
