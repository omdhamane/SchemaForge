/** T005 (feature 008; FR-010 – FR-016, FR-031): the drawing built from the model. */
import { describe, expect, it } from "vitest";
import { EXPORT_COLORS } from "@/domain/export/colors";
import { buildScene, MARGIN, truncate, type Scene, type SceneInput } from "@/domain/export/scene";
import { deepFreeze, type Model } from "@/domain/model";
import { fakeMeasure, fixture } from "./support";

const build = (
  model: Model,
  area: SceneInput["area"] = { kind: "whole" },
  measure: SceneInput["measure"] = fakeMeasure,
) => buildScene({ model, area, title: "t — SchemaForge diagram", colors: EXPORT_COLORS, measure });

const texts = (scene: Scene) =>
  scene.tables.flatMap((t) => t.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : [])));

describe("buildScene", () => {
  it("draws every table with its columns, types and PK / FK / NN badges", () => {
    const model = fixture("junction-table.json");
    // Narrow text, so no name is cut here (truncation has its own tests).
    const scene = build(model, { kind: "whole" }, (text) => text.length);
    expect(scene.tables).toHaveLength(model.schema.tables.length);
    for (const table of model.schema.tables) {
      expect(texts(scene)).toContain(table.name);
      for (const column of table.columns) expect(texts(scene)).toContain(column.name);
    }
    expect(texts(scene)).toEqual(expect.arrayContaining(["PK", "FK", "NN", "bigint"]));
    const keys = scene.tables.flatMap((t) => t.primitives.filter((p) => p.kind === "icon"));
    const pkColumns = model.schema.tables.flatMap((t) => t.primaryKey?.columnIds ?? []);
    expect(keys).toHaveLength(pkColumns.length);
  });

  it("draws one relationship per foreign key with the canvas's path and markers", () => {
    const model = fixture("junction-table.json");
    const scene = build(model);
    expect(scene.edges).toHaveLength(model.schema.foreignKeys.length);
    expect(scene.edges[0]).toMatchObject({ dashed: false });
    expect(["many", "one"]).toContain(scene.edges[0]!.start);
    expect(scene.edges[0]!.path).toBe(
      "M934,107.5 C1115.5729880791744,107.5 -91.57298807917437,95 90,95",
    );
  });

  it("frames the whole diagram with a 32 margin around cards and paths (FR-015)", () => {
    const scene = build(fixture("minimal.json"));
    const card = scene.tables[0]!.box;
    expect(scene.area.x).toBe(card.x - MARGIN);
    expect(scene.area.y).toBe(card.y - MARGIN);
    expect(scene.area.width).toBe(card.width + 2 * MARGIN);
    expect(scene.pixelSize).toEqual({ width: scene.area.width, height: scene.area.height });
  });

  it("includes a self-reference's loop in the bounds", () => {
    const scene = build(fixture("self-reference.json"));
    const card = scene.tables[0]!.box;
    expect(scene.area.y).toBeLessThan(card.y - MARGIN - 40);
  });

  it("current view: the viewport's area at screen size, and only what intersects it (FR-016)", () => {
    const model = fixture("junction-table.json");
    const scene = build(model, {
      kind: "view",
      viewport: { x: -50, y: 0, zoom: 2 },
      canvasSize: { width: 400, height: 300 },
    });
    expect(scene.area).toEqual({ x: 25, y: 0, width: 200, height: 150 });
    expect(scene.pixelSize).toEqual({ width: 400, height: 300 });
    expect(scene.tables).toHaveLength(1);
    expect(scene.tables[0]!.box.x).toBe(96);
  });

  it("leaves out a relationship to a missing table and dashes one it can't derive", () => {
    const model = fixture("junction-table.json");
    const [first, second] = model.schema.foreignKeys;
    const broken = deepFreeze({
      ...model,
      schema: {
        ...model.schema,
        foreignKeys: [
          { ...first!, parentTableId: "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9ZZZ" },
          { ...second!, childColumnIds: ["col_01JC8Q4Z6N7Y5V3K2M1H0G9ZZZ"] },
        ],
      },
    }) as Model;
    const scene = build(broken);
    expect(scene.edges).toHaveLength(1);
    expect(scene.edges[0]!.dashed).toBe(true);
  });

  it("writes '(unnamed)' and 'No columns' like the canvas", () => {
    const model = fixture("minimal.json");
    const table = model.schema.tables[0]!;
    const m = deepFreeze({
      ...model,
      schema: {
        ...model.schema,
        tables: [{ ...table, name: "", columns: [], primaryKey: null }],
      },
    }) as Model;
    expect(texts(build(m))).toEqual(["(unnamed)", "No columns"]);
  });

  it("holds no model ID anywhere (FR-031)", () => {
    const json = JSON.stringify(build(fixture("junction-table.json")));
    expect(json).not.toMatch(/tbl_|col_|fk_|pk_|idx_|uq_/);
  });
});

describe("truncate", () => {
  it("keeps text that fits, otherwise the longest prefix with an ellipsis", () => {
    expect(truncate("orders", 42, "name", fakeMeasure)).toBe("orders");
    expect(truncate("customer_address", 42, "name", fakeMeasure)).toBe("custo…");
    expect(truncate("abc", 0, "name", fakeMeasure)).toBe("…");
  });

  it("never splits a surrogate pair", () => {
    expect(truncate("😀😀😀😀", 21, "name", fakeMeasure)).toBe("😀😀…");
  });
});
