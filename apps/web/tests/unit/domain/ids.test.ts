/** T020 — stable, monotonic, injectable element IDs (FR-004, research R3). */
import { describe, expect, it } from "vitest";
import { createIdFactory, ID_KINDS, ID_PATTERN, isIdOfKind } from "@/domain/ids";

/** Deterministic PRNG (mulberry32) for reproducible tests. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("createIdFactory", () => {
  it("produces IDs matching ^(tbl|col|pk|uq|idx|fk|row)_<26 Crockford chars>$ for every kind", () => {
    const ids = createIdFactory({ now: () => 1_700_000_000_000, random: seeded(1) });
    for (const kind of ID_KINDS) {
      const id = ids.newId(kind);
      expect(id).toMatch(/^(tbl|col|pk|uq|idx|fk|row)_[0-9A-HJKMNP-TV-Z]{26}$/);
      expect(id).toMatch(ID_PATTERN);
      expect(id.startsWith(`${kind}_`)).toBe(true);
      expect(isIdOfKind(id, kind)).toBe(true);
    }
  });

  it("is strictly increasing within the same millisecond (monotonic)", () => {
    const ids = createIdFactory({ now: () => 1_700_000_000_000, random: seeded(2) });
    const generated = Array.from({ length: 50 }, () => ids.newId("col"));
    const sorted = [...generated].sort();
    expect(generated).toEqual(sorted);
    expect(new Set(generated).size).toBe(generated.length);
  });

  it("sorts by creation time across milliseconds", () => {
    let t = 1_700_000_000_000;
    const ids = createIdFactory({ now: () => t, random: seeded(3) });
    const first = ids.newId("tbl");
    t += 1;
    const second = ids.newId("tbl");
    expect(first < second).toBe(true);
  });

  it("is deterministic for the same injected clock and seed", () => {
    const make = () => createIdFactory({ now: () => 1_700_000_000_000, random: seeded(42) });
    const a = make();
    const b = make();
    const seqA = ["tbl", "col", "col", "pk"].map((k) => a.newId(k as never));
    const seqB = ["tbl", "col", "col", "pk"].map((k) => b.newId(k as never));
    expect(seqA).toEqual(seqB);
  });

  it("never reuses an ID across kinds sharing one factory", () => {
    const ids = createIdFactory({ now: () => 1_700_000_000_000, random: seeded(4) });
    const bodies = ID_KINDS.flatMap((kind) => [ids.newId(kind), ids.newId(kind)]).map((id) =>
      id.slice(id.indexOf("_") + 1),
    );
    expect(new Set(bodies).size).toBe(bodies.length);
  });

  it("works with the default clock and secure random source", () => {
    const ids = createIdFactory();
    expect(ids.newId("fk")).toMatch(/^fk_[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it("rejects IDs of the wrong kind or shape", () => {
    expect(isIdOfKind("tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E", "col")).toBe(false);
    expect(isIdOfKind("tbl_01jc8q4z6n7y5v3k2m1h0g9f8e", "tbl")).toBe(false);
    expect(isIdOfKind("tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8", "tbl")).toBe(false);
  });
});
