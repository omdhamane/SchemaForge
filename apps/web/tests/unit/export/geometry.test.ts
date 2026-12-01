/** T003 (feature 008, research R3): the canvas geometry the export reproduces. */
import { describe, expect, it } from "vitest";
import { cubicPoints, edgePath, handlePoints, rowTop, tableSize } from "@/domain/export/geometry";

describe("table card geometry", () => {
  it("is 256 wide; 36 px header, 24 px rows with 1 px dividers, 1 px border (measured 62 / 87 px)", () => {
    expect(tableSize(0)).toEqual({ width: 256, height: 70 });
    expect(tableSize(1)).toEqual({ width: 256, height: 62 });
    expect(tableSize(2)).toEqual({ width: 256, height: 87 });
    expect(rowTop(0)).toBe(37);
    expect(rowTop(1)).toBe(62);
  });

  it("connects 6 px outside the card at mid-height", () => {
    expect(handlePoints({ x: 672, y: 64 }, tableSize(2))).toEqual({
      source: { x: 934, y: 107.5 },
      target: { x: 666, y: 107.5 },
    });
  });
});

describe("edgePath", () => {
  it("matches the canvas's path for a plain relationship (measured in the editor)", () => {
    expect(
      edgePath({
        source: { x: 934, y: 107.5 },
        target: { x: 90, y: 95 },
        selfReference: false,
        parallelIndex: 0,
        parallelCount: 1,
      }),
    ).toBe("M934,107.5 C1115.5729880791744,107.5 -91.57298807917437,95 90,95");
  });

  it("loops a self-reference over the table (measured in the editor)", () => {
    expect(
      edgePath({
        source: { x: 358, y: 107.5 },
        target: { x: 90, y: 107.5 },
        selfReference: true,
        parallelIndex: 0,
        parallelCount: 1,
      }),
    ).toBe("M 358 107.5 C 448 17.5, 0 17.5, 90 107.5");
  });

  it("offsets parallel relationships by 18 around the middle", () => {
    const ends = { source: { x: 400, y: 100 }, target: { x: 0, y: 100 }, selfReference: false };
    const first = cubicPoints(edgePath({ ...ends, parallelIndex: 0, parallelCount: 2 }));
    const second = cubicPoints(edgePath({ ...ends, parallelIndex: 1, parallelCount: 2 }));
    expect(first[0].y).toBe(91);
    expect(second[0].y).toBe(109);
  });
});
