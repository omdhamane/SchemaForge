/**
 * Folding tall layers after a layered auto-layout (FR-060, FR-062, ADR-0003). A layer is a column
 * of tables; a layer taller than the chosen height is split into side-by-side sub-columns so the
 * whole diagram fits the canvas shape and Fit view can show every table at ≥ 10 % zoom.
 */
import { describe, expect, it } from "vitest";
import { foldTallLayers, type PlacedBox } from "@/domain/layout/fold";

const box = (id: string, x: number, y: number, height = 296, width = 256): PlacedBox => ({
  id,
  x,
  y,
  width,
  height,
});

/** Layers at x = 0, 352, 704…; each layer stacks `count` tables with 48 px gaps. */
function layered(counts: number[]): PlacedBox[] {
  const boxes: PlacedBox[] = [];
  counts.forEach((count, layer) => {
    for (let i = 0; i < count; i++) boxes.push(box(`L${layer}N${i}`, layer * 352, i * (296 + 48)));
  });
  return boxes;
}

const bounds = (boxes: PlacedBox[]) => {
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  return {
    width: Math.max(...boxes.map((b) => b.x + b.width)) - left,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - top,
  };
};
/** Smallest gap between any two boxes, horizontally or vertically (negative = overlap). */
function minGap(boxes: PlacedBox[]): number {
  let gap = Infinity;
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const dx = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
      const dy = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
      gap = Math.min(gap, Math.max(dx, dy));
    }
  return gap;
}
const byId = (boxes: PlacedBox[]) => new Map(boxes.map((b) => [b.id, b]));

describe("foldTallLayers", () => {
  it("returns the input unchanged when the diagram already suits the canvas shape", () => {
    const input = layered([2, 3, 2]);
    expect(foldTallLayers(input, { aspectRatio: 1.5 })).toEqual(input);
  });

  it("splits a tall layer into side-by-side sub-columns that fit the canvas shape", () => {
    const input = layered([1, 3, 24, 21, 15, 3, 1]);
    const before = bounds(input);
    const folded = foldTallLayers(input, { aspectRatio: 1.25 });
    const after = bounds(folded);
    expect(before.height / before.width).toBeGreaterThan(2);
    expect(after.height).toBeLessThan(before.height / 2);
    // The zoom Fit view needs for a 1.25:1 canvas improves by more than 2×.
    const need = (b: { width: number; height: number }) => Math.max(b.width / 1.25, b.height);
    expect(need(after)).toBeLessThan(need(before) / 2);
  });

  it("never overlaps and keeps at least 48 px between tables", () => {
    const folded = foldTallLayers(layered([1, 3, 24, 21, 15, 3, 1]), { aspectRatio: 1.25 });
    expect(minGap(folded)).toBeGreaterThanOrEqual(48);
  });

  it("keeps the left-to-right layer order and the top-to-bottom order within a layer", () => {
    const input = layered([2, 20, 5]);
    const folded = byId(foldTallLayers(input, { aspectRatio: 1.5 }));
    const layer = (n: number) =>
      input.filter((b) => b.id.startsWith(`L${n}N`)).map((b) => folded.get(b.id)!);
    const rightEdge = (bs: PlacedBox[]) => Math.max(...bs.map((b) => b.x + b.width));
    const leftEdge = (bs: PlacedBox[]) => Math.min(...bs.map((b) => b.x));
    expect(rightEdge(layer(0))).toBeLessThan(leftEdge(layer(1)));
    expect(rightEdge(layer(1))).toBeLessThan(leftEdge(layer(2)));
    // Within the folded layer, reading column by column, top to bottom, gives the original order.
    const order = [...layer(1)].sort((a, b) => a.x - b.x || a.y - b.y).map((b) => b.id);
    expect(order).toEqual(input.filter((b) => b.id.startsWith("L1N")).map((b) => b.id));
  });

  it("handles tables of different sizes and keeps every table", () => {
    const input = [
      box("a", 0, 0, 120, 200),
      box("b", 0, 170, 600, 300),
      box("c", 0, 820, 200, 256),
      box("d", 0, 1068, 900, 256),
      box("e", 400, 0, 200, 256),
    ];
    const folded = foldTallLayers(input, { aspectRatio: 2 });
    expect(folded.map((b) => b.id).sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(minGap(folded)).toBeGreaterThanOrEqual(48);
    for (const b of folded)
      expect([b.width, b.height]).toEqual([
        byId(input).get(b.id)!.width,
        byId(input).get(b.id)!.height,
      ]);
  });

  it("is deterministic and starts at the original top-left corner", () => {
    const input = layered([1, 18, 9]).map((b) => ({ ...b, x: b.x + 96, y: b.y + 64 }));
    const once = foldTallLayers(input, { aspectRatio: 1.4 });
    expect(foldTallLayers(input, { aspectRatio: 1.4 })).toEqual(once);
    expect(Math.min(...once.map((b) => b.x))).toBe(96);
    expect(Math.min(...once.map((b) => b.y))).toBe(64);
  });

  it("returns an empty list for no tables", () => {
    expect(foldTallLayers([], { aspectRatio: 1.5 })).toEqual([]);
  });
});
