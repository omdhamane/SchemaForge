/** T099 — the performance fixture is valid, the promised size, and reproducible from its seed. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateCanonicalModel as validate } from "../generated/ts/index";
import { PERF_FIXTURE_PATH, generatePerfFixture } from "../scripts/generate-perf-fixture";

const text = readFileSync(PERF_FIXTURE_PATH, "utf8");
const model = JSON.parse(text) as {
  schema: {
    tables: Array<{ name: string; columns: unknown[] }>;
    foreignKeys: Array<{ childTableId: string; parentTableId: string }>;
  };
  layout: { tables: Record<string, { x: number; y: number }> };
};

describe("perf/large-100t-1000c.json", () => {
  it("matches the generator output byte for byte (deterministic, fixed seed)", () => {
    expect(generatePerfFixture()).toBe(text);
    expect(generatePerfFixture()).toBe(generatePerfFixture());
  });

  it("is a structurally valid canonical-schema.v1 document", () => {
    expect(validate(model)).toBe(true);
  });

  it("has 100 tables, 1,000 columns and about 150 foreign keys", () => {
    expect(model.schema.tables).toHaveLength(100);
    expect(model.schema.tables.reduce((n, t) => n + t.columns.length, 0)).toBe(1000);
    expect(model.schema.foreignKeys.length).toBeGreaterThanOrEqual(130);
    expect(model.schema.foreignKeys.length).toBeLessThanOrEqual(170);
    expect(new Set(model.schema.tables.map((t) => t.name.toLowerCase())).size).toBe(100);
  });

  it("places every table on the 16 px grid", () => {
    const positions = Object.values(model.layout.tables);
    expect(positions).toHaveLength(100);
    for (const p of positions) expect([p.x % 16, p.y % 16]).toEqual([0, 0]);
  });
});
