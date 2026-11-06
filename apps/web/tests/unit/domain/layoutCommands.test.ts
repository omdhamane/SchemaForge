/** T085 — layout commands change only the layout (FR-061–FR-063, FR-087). */
import { describe, expect, it } from "vitest";
import { apply } from "@/domain/commands/core";
import { autoLayoutApply, moveTable, setViewport } from "@/domain/commands/layoutCommands";
import { createTable } from "@/domain/commands/tableCommands";
import { emptyModel, type Model } from "@/domain/model";
import { applyOk, applyRejected, testContext } from "../../support/domain";

const ctx = testContext();

function threeTables(): Model {
  let m = emptyModel();
  for (const name of ["a", "b", "c"]) m = applyOk(m, createTable({ name }), ctx);
  return m;
}
const ids = (m: Model) => m.schema.tables.map((t) => t.id);

describe("moveTable", () => {
  it("snaps the final position to the 16 px grid", () => {
    const m = threeTables();
    const [a] = ids(m);
    const moved = applyOk(m, moveTable(a!, { x: 1001.6, y: -23 }), ctx);
    expect(moved.layout.tables[a!]).toEqual({ x: 1008, y: -16 });
  });

  it("leaves the schema object untouched and is a model change (dirty)", () => {
    const m = threeTables();
    const result = apply({ model: m, revision: 3 }, moveTable(ids(m)[0]!, { x: 512, y: 512 }), ctx);
    expect(result.model.schema).toBe(m.schema);
    expect(result.viewOnly).toBe(false);
    expect(result.revision).toBe(4);
  });

  it("is a no-op when the snapped position does not change", () => {
    const m = threeTables();
    const [a] = ids(m);
    const p = m.layout.tables[a!]!;
    expect(applyOk(m, moveTable(a!, { x: p.x + 3, y: p.y - 4 }), ctx)).toBe(m);
  });
});

describe("autoLayoutApply", () => {
  it("replaces the given positions atomically, snapped, in one revision", () => {
    const m = threeTables();
    const [a, b, c] = ids(m);
    const result = apply(
      { model: m, revision: 0 },
      autoLayoutApply({
        [a!]: { x: 10, y: 10 },
        [b!]: { x: 300.4, y: 7 },
        [c!]: { x: 600, y: 200 },
      }),
      ctx,
    );
    expect(result.ok).toBe(true);
    expect(result.revision).toBe(1);
    expect(result.model.layout.tables).toEqual({
      [a!]: { x: 16, y: 16 },
      [b!]: { x: 304, y: 0 },
      [c!]: { x: 608, y: 208 },
    });
    expect(result.model.schema).toBe(m.schema);
  });

  it("keeps tables that are not in the result, and ignores unknown table IDs", () => {
    const m = threeTables();
    const [a, b] = ids(m);
    const before = m.layout.tables[b!];
    const after = applyOk(
      m,
      autoLayoutApply({ [a!]: { x: 0, y: 0 }, tbl_missing: { x: 5, y: 5 } }),
      ctx,
    );
    expect(after.layout.tables[b!]).toEqual(before);
    expect(after.layout.tables.tbl_missing).toBeUndefined();
  });

  it("is a no-op for an empty result", () => {
    const m = threeTables();
    expect(applyOk(m, autoLayoutApply({}), ctx)).toBe(m);
  });
});

describe("setViewport", () => {
  it("is view-only: never marks the model dirty (FR-087)", () => {
    const m = threeTables();
    const result = apply(
      { model: m, revision: 2 },
      setViewport({ x: 40, y: -20, zoomPercent: 150 }),
      ctx,
    );
    expect(result.viewOnly).toBe(true);
    expect(result.revision).toBe(2);
    expect(result.model.layout.viewport).toEqual({ x: 40, y: -20, zoomPercent: 150 });
    expect(result.model.schema).toBe(m.schema);
  });

  it("rounds x/y and zoomPercent to integers and clamps zoom to 10–400", () => {
    const m = emptyModel();
    const vp = (input: { x: number; y: number; zoomPercent: number }) =>
      applyOk(m, setViewport(input), ctx).layout.viewport;
    expect(vp({ x: 10.6, y: -3.4, zoomPercent: 87.5 })).toEqual({ x: 11, y: -3, zoomPercent: 88 });
    expect(vp({ x: 0, y: 0, zoomPercent: 2 }).zoomPercent).toBe(10);
    expect(vp({ x: 0, y: 0, zoomPercent: 900 }).zoomPercent).toBe(400);
    expect(Object.is(vp({ x: -0.2, y: 0, zoomPercent: 100 }).x, -0)).toBe(false);
  });

  it("is a no-op when nothing changes after rounding", () => {
    const m = emptyModel();
    expect(applyOk(m, setViewport({ x: 0.3, y: -0.2, zoomPercent: 100.4 }), ctx)).toBe(m);
  });

  it("rejects non-finite input", () => {
    expect(
      applyRejected(emptyModel(), setViewport({ x: Number.NaN, y: 0, zoomPercent: 100 }), ctx),
    ).toMatch(/finite/);
  });
});

describe("modelBounds (fit view for tables never rendered)", () => {
  it("covers every table's position and size, using measured sizes when known", async () => {
    const { modelBounds, estimateTableSize } = await import("@/domain/layout/placement");
    let m = threeTables();
    const [a, b, c] = ids(m);
    m = applyOk(m, moveTable(a!, { x: -160, y: 32 }), ctx);
    m = applyOk(m, moveTable(c!, { x: 4000, y: 2400 }), ctx);
    const est = estimateTableSize(m.schema.tables[2]!);
    const bounds = modelBounds(m, new Map([[b!, { width: 500, height: 900 }]]));
    const bPos = m.layout.tables[b!]!;
    expect(bounds).toEqual({
      x: -160,
      y: 32,
      width: 4000 + est.width - -160,
      height: Math.max(2400 + est.height, bPos.y + 900) - 32,
    });
  });

  it("is null for a model without positioned tables", async () => {
    const { modelBounds } = await import("@/domain/layout/placement");
    expect(modelBounds(emptyModel())).toBeNull();
  });
});
