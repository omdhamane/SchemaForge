/** T068 — canonical serialization (FR-081, FR-082, contracts/serialization.md). */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { serialize } from "@/domain/serialization/serialize";
import { deepFreeze, emptyModel, type Model } from "@/domain/model";
import { FIXTURES_DIR } from "../../support/paths";

const VALID = join(FIXTURES_DIR, "valid");
const T1 = "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9A01";
const T2 = "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9A00"; // lower ID than T1
const C1 = "col_01JC8Q4Z6N7Y5V3K2M1H0G9B01";
const C2 = "col_01JC8Q4Z6N7Y5V3K2M1H0G9B02";

const column = (id: string, name: string) => ({
  id,
  name,
  dataType: "text" as const,
  length: null,
  precision: null,
  scale: null,
  nullable: true,
  default: null,
  identity: false,
});

/** Two tables in non-canonical order, with unsorted constraints and an orphan layout entry. */
function messy(): Model {
  const base = emptyModel();
  return deepFreeze({
    ...base,
    schema: {
      tables: [
        {
          id: T1,
          name: "Ärger — ünïcode",
          columns: [column(C2, "zeta"), column(C1, "alpha")], // user order must be kept
          primaryKey: null,
          uniqueConstraints: [
            { id: "uq_01JC8Q4Z6N7Y5V3K2M1H0G9D02", name: null, columnIds: [C2] },
            { id: "uq_01JC8Q4Z6N7Y5V3K2M1H0G9D01", name: null, columnIds: [C1, C2] },
          ],
          indexes: [
            {
              id: "idx_01JC8Q4Z6N7Y5V3K2M1H0G9E02",
              name: null,
              columnIds: [C2, C1],
              unique: false,
            },
            { id: "idx_01JC8Q4Z6N7Y5V3K2M1H0G9E01", name: null, columnIds: [C1], unique: true },
          ],
        },
        {
          id: T2,
          name: "audit",
          columns: [],
          primaryKey: null,
          uniqueConstraints: [],
          indexes: [],
        },
      ],
      foreignKeys: [
        {
          id: "fk_01JC8Q4Z6N7Y5V3K2M1H0G9F02",
          name: null,
          childTableId: T1,
          childColumnIds: [C2],
          parentTableId: T1,
          parentColumnIds: [C1],
          onDelete: "NO ACTION",
          onUpdate: "NO ACTION",
        },
        {
          id: "fk_01JC8Q4Z6N7Y5V3K2M1H0G9F01",
          name: null,
          childTableId: T1,
          childColumnIds: [C1],
          parentTableId: T1,
          parentColumnIds: [C2],
          onDelete: "CASCADE",
          onUpdate: "NO ACTION",
        },
      ],
    },
    layout: {
      tables: {
        [T1]: { x: 96, y: 64 },
        [T2]: { x: 416, y: 64 },
        tbl_01JC8Q4Z6N7Y5V3K2M1H0G9ZZZ: { x: 0, y: 0 },
      },
      viewport: { x: 12.4, y: -7.6, zoomPercent: 125 },
    },
  });
}

describe("byte format (rules 1–6)", () => {
  const text = serialize(messy());

  it("uses 2-space indentation, LF line endings, and exactly one trailing newline", () => {
    expect(text).not.toContain("\r");
    expect(text.endsWith("}\n")).toBe(true);
    expect(text.endsWith("\n\n")).toBe(false);
    expect(text.split("\n")[1]).toMatch(/^ {2}"dialect": "postgresql",$/);
  });

  it("has no BOM and writes non-ASCII characters literally", () => {
    expect(text.charCodeAt(0)).toBe("{".charCodeAt(0));
    expect(text).toContain('"Ärger — ünïcode"');
    expect(text).not.toMatch(/\\u00c4|\\u2014/i);
  });

  it("sorts object keys by UTF-16 code unit at every level", () => {
    const keysInOrder = (json: unknown): boolean => {
      if (Array.isArray(json)) return json.every(keysInOrder);
      if (json && typeof json === "object") {
        const keys = Object.keys(json);
        return (
          keys.every((k, i) => i === 0 || (keys[i - 1] as string) < k) &&
          Object.values(json).every(keysInOrder)
        );
      }
      return true;
    };
    expect(keysInOrder(JSON.parse(text))).toBe(true);
    expect(text.indexOf('"dialect"')).toBeLessThan(text.indexOf('"formatVersion"'));
  });

  it("always writes null fields and writes only integers", () => {
    const parsed = JSON.parse(text) as Model;
    expect(Object.keys(parsed.schema.tables[1]!)).toContain("primaryKey");
    expect(text).toContain('"primaryKey": null');
    expect(text).not.toMatch(/\d\.\d/);
    expect(parsed.layout.viewport).toEqual({ x: 12, y: -8, zoomPercent: 125 });
  });

  it("escapes control characters with the shortest JSON escapes", () => {
    const m = messy();
    const withControl = deepFreeze({
      ...m,
      schema: {
        ...m.schema,
        tables: m.schema.tables.map((t) => (t.id === T2 ? { ...t, name: 'a"b\\c\n\t\u0001' } : t)),
      },
    });
    expect(serialize(withControl)).toContain('"name": "a\\"b\\\\c\\n\\t\\u0001"');
  });
});

describe("element order and normalization", () => {
  const parsed = JSON.parse(serialize(messy())) as Model;

  it("sorts tables, foreign keys, unique constraints, and indexes by ID", () => {
    expect(parsed.schema.tables.map((t) => t.id)).toEqual([T2, T1]);
    expect(parsed.schema.foreignKeys.map((f) => f.id.slice(-3))).toEqual(["F01", "F02"]);
    const t1 = parsed.schema.tables[1]!;
    expect(t1.uniqueConstraints.map((u) => u.id.slice(-3))).toEqual(["D01", "D02"]);
    expect(t1.indexes.map((i) => i.id.slice(-3))).toEqual(["E01", "E02"]);
  });

  it("keeps column order and key column order as defined", () => {
    const t1 = parsed.schema.tables[1]!;
    expect(t1.columns.map((c) => c.name)).toEqual(["zeta", "alpha"]);
    expect(t1.indexes[1]?.columnIds).toEqual([C2, C1]);
    expect(t1.uniqueConstraints[0]?.columnIds).toEqual([C1, C2]);
  });

  it("drops layout entries for tables that do not exist", () => {
    expect(Object.keys(parsed.layout.tables)).toEqual([T2, T1]);
  });

  it("does not write derived names", () => {
    expect(parsed.schema.foreignKeys.every((f) => f.name === null)).toBe(true);
    expect(serialize(messy())).not.toMatch(/_fkey|_idx"|_key"/);
  });

  it("does not modify the model it serializes", () => {
    const m = messy();
    serialize(m);
    expect(m.schema.tables[0]?.id).toBe(T1);
  });

  it("is deterministic: the same model always gives the same bytes", () => {
    expect(serialize(messy())).toBe(serialize(messy()));
  });
});

describe("invariants", () => {
  it("throws if a table position is not a multiple of 16 (positions snap when a move ends)", () => {
    const m = messy();
    const off = deepFreeze({
      ...m,
      layout: { ...m.layout, tables: { ...m.layout.tables, [T1]: { x: 100, y: 64 } } },
    });
    expect(() => serialize(off)).toThrow(/multiple of 16/);
  });

  it("clamps and rounds zoomPercent into 10–400", () => {
    const m = messy();
    const zoomed = (z: number) =>
      (
        JSON.parse(
          serialize(
            deepFreeze({ ...m, layout: { ...m.layout, viewport: { x: 0, y: 0, zoomPercent: z } } }),
          ),
        ) as Model
      ).layout.viewport.zoomPercent;
    expect([zoomed(4), zoomed(999), zoomed(149.6)]).toEqual([10, 400, 150]);
  });
});

describe("golden files (FR-082)", () => {
  it.each(
    readdirSync(VALID)
      .filter((f) => f.endsWith(".json"))
      .sort(),
  )("valid/%s re-serializes byte-for-byte", (file) => {
    const bytes = readFileSync(join(VALID, file), "utf8");
    expect(serialize(JSON.parse(bytes) as Model)).toBe(bytes);
  });
});
