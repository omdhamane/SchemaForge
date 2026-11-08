/** T070 — opening untrusted files safely (FR-083, FR-084, Constitution IV.8, V.6). */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { estimateTableSize } from "@/domain/layout/placement";
import type { Model } from "@/domain/model";
import { MAX_FILE_BYTES, safeParse } from "@/domain/serialization/parse";
import { FIXTURES_DIR } from "../../support/paths";

const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text);
const minimal = () =>
  JSON.parse(readFileSync(join(FIXTURES_DIR, "valid/minimal.json"), "utf8")) as Model;
const fail = (input: Uint8Array) => {
  const result = safeParse(input);
  expect(result.ok).toBe(false);
  return result.ok ? "" : result.message;
};

afterEach(() => {
  delete (Object.prototype as Record<string, unknown>).polluted;
});

describe("refused before or during parsing", () => {
  it("refuses files larger than 10 MB without parsing them", () => {
    const big = new Uint8Array(MAX_FILE_BYTES + 1).fill(0x20);
    expect(MAX_FILE_BYTES).toBe(10 * 1024 * 1024);
    expect(fail(big)).toMatch(/larger than 10 MB/);
  });

  it("refuses invalid UTF-8 and malformed JSON with clear messages", () => {
    expect(fail(new Uint8Array([0x7b, 0xff, 0x7d]))).toMatch(/UTF-8/);
    expect(fail(bytes("{ not json"))).toMatch(/not valid JSON/);
    expect(fail(bytes(""))).toMatch(/not valid JSON/);
  });

  it("says when a JSON file is not a SchemaForge model at all", () => {
    expect(fail(bytes('{"hello": "world"}'))).toMatch(/not a SchemaForge model/i);
    expect(fail(bytes("[]"))).toMatch(/not a SchemaForge model/i);
  });

  it("refuses an unsupported format version with a version-specific message", () => {
    expect(fail(bytes(JSON.stringify({ ...minimal(), formatVersion: 2 })))).toMatch(
      /unsupported format version 2/i,
    );
  });

  it.each(readdirSync(join(FIXTURES_DIR, "invalid-structure")).sort())(
    "refuses invalid-structure/%s",
    (file) => {
      const message = fail(readFileSync(join(FIXTURES_DIR, "invalid-structure", file)));
      expect(message.length).toBeGreaterThan(10);
    },
  );
});

describe("prototype pollution (V.6)", () => {
  it("drops __proto__, constructor, and prototype keys and never pollutes Object.prototype", () => {
    const model = minimal();
    const evil = JSON.stringify(model).replace(
      '"dialect"',
      '"__proto__": {"polluted": true}, "constructor": {"prototype": {"polluted": true}}, "prototype": 1, "dialect"',
    );
    const result = safeParse(bytes(evil));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.keys(result.model)).not.toContain("__proto__");
      expect(Object.prototype.hasOwnProperty.call(result.model, "constructor")).toBe(false);
    }
  });

  it("drops dangerous keys at any depth", () => {
    // JSON.stringify output is compact ("layout":{), so match that exactly.
    const evil = JSON.stringify(minimal()).replace(
      '"layout":{',
      '"layout":{"__proto__":{"polluted":1},',
    );
    expect(evil).toContain('"__proto__"');
    const result = safeParse(bytes(evil));
    expect(result.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("accepted files", () => {
  it("returns a deep-frozen model for a valid file", () => {
    const result = safeParse(readFileSync(join(FIXTURES_DIR, "valid/minimal.json")));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.model.schema.tables[0]?.name).toBe("customer");
      expect(Object.isFrozen(result.model.schema.tables[0])).toBe(true);
    }
  });

  it("opens work-in-progress models that have semantic errors (FR-073)", () => {
    const result = safeParse(readFileSync(join(FIXTURES_DIR, "semantic/v002-empty-name.json")));
    expect(result.ok).toBe(true);
  });

  it("accepts a UTF-8 BOM", () => {
    const text = readFileSync(join(FIXTURES_DIR, "valid/minimal.json"), "utf8");
    expect(safeParse(bytes(`\uFEFF${text}`)).ok).toBe(true);
  });
});

describe("layout reconciliation", () => {
  const twoTables = () => {
    const m = minimal();
    const t = m.schema.tables[0]!;
    const copy = (n: string) => ({
      ...t,
      id: `tbl_01JC8Q4Z6N7Y5V3K2M1H0G9${n}`,
      name: `t${n}`,
      columns: [],
      primaryKey: null,
    });
    return { ...m, schema: { ...m.schema, tables: [t, copy("A01"), copy("A02")] } };
  };

  it("ignores layout entries for unknown tables", () => {
    const m = minimal();
    const withOrphan = {
      ...m,
      layout: {
        ...m.layout,
        tables: { ...m.layout.tables, tbl_01JC8Q4Z6N7Y5V3K2M1H0G9ZZZ: { x: 0, y: 0 } },
      },
    };
    const result = safeParse(bytes(JSON.stringify(withOrphan)));
    expect(result.ok && Object.keys(result.model.layout.tables)).toEqual([
      "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E",
    ]);
  });

  it("auto-places tables without a layout entry, on the grid and without overlap", () => {
    const result = safeParse(bytes(JSON.stringify(twoTables())));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const rects = result.model.schema.tables.map((t) => {
      const p = result.model.layout.tables[t.id];
      expect(p).toBeDefined();
      expect([p!.x % 16, p!.y % 16]).toEqual([0, 0]);
      return { ...p!, ...estimateTableSize(t) };
    });
    const overlap = rects.some((a, i) =>
      rects.some(
        (b, j) =>
          i < j &&
          a.x < b.x + b.width &&
          b.x < a.x + a.width &&
          a.y < b.y + b.height &&
          b.y < a.y + a.height,
      ),
    );
    expect(overlap).toBe(false);
    expect(result.model.layout.tables["tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E"]).toEqual({ x: 96, y: 64 });
  });

  it("snaps positions from other tools to the 16 px grid", () => {
    const m = minimal();
    const off = {
      ...m,
      layout: { ...m.layout, tables: { tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E: { x: 100, y: 57 } } },
    };
    const result = safeParse(bytes(JSON.stringify(off)));
    expect(result.ok && result.model.layout.tables["tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E"]).toEqual({
      x: 96,
      y: 64,
    });
  });
});

describe("well-formed Unicode (rule 11, T077a)", () => {
  // Other refused/ files (for example nan-literal.json) are covered stage by stage in
  // tests/contract/document-fixtures.test.ts (feature 003).
  it("refuses refused/lone-surrogate.json", () => {
    expect(fail(readFileSync(join(FIXTURES_DIR, "refused", "lone-surrogate.json")))).toBe(
      "The file contains invalid Unicode text.",
    );
  });

  it("checks object keys as well as values", () => {
    // The JSON text must contain the six-character escape \udc00 (a raw lone surrogate would be
    // replaced by U+FFFD when encoded to bytes, hiding the problem).
    const escape = `${String.fromCharCode(92)}udc00`;
    const evil = JSON.stringify(minimal()).replace('"layout":{', `"layout":{"bad${escape}key":1,`);
    expect(evil).toContain(escape);
    expect(fail(bytes(evil))).toBe("The file contains invalid Unicode text.");
  });

  it("accepts properly paired surrogates (e.g. emoji)", () => {
    const m = minimal();
    const emoji = JSON.stringify({
      ...m,
      schema: { ...m.schema, tables: [{ ...m.schema.tables[0]!, name: "orders 😀" }] },
    });
    expect(safeParse(bytes(emoji)).ok).toBe(true);
  });
});
