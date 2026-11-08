/** T037 — default-value grammar (FR-024, contracts/validation-rules.md, Constitution IV.3). */
import { describe, expect, it, vi } from "vitest";
import { classifyDefault } from "@/domain/defaults";
import { DATA_TYPES, type DataType } from "@/domain/dataTypes";

const col = (dataType: DataType, nullable = true) => ({ dataType, nullable });
const kind = (text: string, dataType: DataType, nullable = true) =>
  classifyDefault(text, col(dataType, nullable)).kind;

/** Expected compatibility per contracts/validation-rules.md "Default grammar". */
const COMPATIBLE: Record<string, readonly DataType[]> = {
  integer: ["smallint", "integer", "bigint", "numeric", "decimal", "real", "double precision"],
  decimal: ["numeric", "decimal", "real", "double precision"],
  string: [
    "char",
    "varchar",
    "text",
    "date",
    "time",
    "timestamp",
    "timestamptz",
    "interval",
    "uuid",
    "json",
    "jsonb",
    "bytea",
  ],
  boolean: ["boolean"],
  now: ["date", "time", "timestamp", "timestamptz"],
  uuid: ["uuid"],
};

const SAMPLES: Record<keyof typeof COMPATIBLE, string[]> = {
  integer: ["0", "42", "-7", "  12  "],
  decimal: ["3.14", "-0.5", "1.5e3", "2E-4", "-1.25E+2", "1e5"],
  string: ["''", "'abc'", "'it''s'", "'2024-01-01'", "  'x'  "],
  boolean: ["true", "FALSE", "True"],
  now: ["now()", "NOW()", "current_timestamp", "CURRENT_TIMESTAMP"],
  uuid: ["gen_random_uuid()", "GEN_RANDOM_UUID()"],
};

describe("allowed forms and type compatibility", () => {
  for (const [form, samples] of Object.entries(SAMPLES)) {
    const allowed = new Set(COMPATIBLE[form]);
    describe(form, () => {
      it.each(samples)("%j is ok on compatible types and a type mismatch elsewhere", (text) => {
        for (const type of DATA_TYPES) {
          expect(kind(text, type), `${text} on ${type}`).toBe(
            allowed.has(type) ? "ok" : "typeMismatch",
          );
        }
      });
    });
  }
});

describe("NULL", () => {
  it.each(["NULL", "null", " Null "])("%j is ok on any nullable column", (text) => {
    for (const type of DATA_TYPES) expect(kind(text, type, true)).toBe("ok");
  });

  it("is a type mismatch on a NOT NULL column (SF-V041)", () => {
    expect(kind("NULL", "text", false)).toBe("typeMismatch");
  });
});

describe("not allowed (SF-V040)", () => {
  it.each([
    "random()",
    "1::int",
    "a + b",
    "1 + 1",
    "abc",
    "'unterminated",
    "'a' || 'b'",
    "now ()",
    "now",
    "current_timestamp()",
    "gen_random_uuid",
    "+1",
    "1.",
    ".5",
    "0x1F",
    "'a''",
    "''''x",
    "",
    "   ",
    "(1)",
    "-",
    "true;",
    "nextval('seq')",
  ])("%j is not allowed", (text) => {
    expect(kind(text, "text")).toBe("notAllowed");
    expect(kind(text, "integer")).toBe("notAllowed");
  });
});

describe("NUL characters (SF-V040, feature 003 research R14)", () => {
  // PostgreSQL rejects U+0000 anywhere in SQL text, so such a default could never be emitted.
  const NUL = String.fromCharCode(0);
  it.each(["text", "varchar", "bytea", "json"] as const)(
    "a string literal with NUL on %s",
    (type) => {
      expect(kind(`'a${NUL}b'`, type)).toBe("notAllowed");
      expect(kind(`'${NUL}'`, type)).toBe("notAllowed");
    },
  );

  it("still allows other control characters in a string literal", () => {
    expect(kind(`'a${String.fromCharCode(1)}b'`, "text")).toBe("ok");
  });
});

describe("safety (Constitution IV.3)", () => {
  it("never evaluates its input", () => {
    const spy = vi.spyOn(globalThis, "eval");
    const FunctionSpy = vi.spyOn(globalThis, "Function");
    classifyDefault("(() => { throw new Error('evaluated') })()", col("text"));
    classifyDefault("globalThis.pwned = 1", col("text"));
    expect(spy).not.toHaveBeenCalled();
    expect(FunctionSpy).not.toHaveBeenCalled();
    expect((globalThis as { pwned?: unknown }).pwned).toBeUndefined();
  });

  it("handles very long input quickly (no catastrophic backtracking)", () => {
    const start = performance.now();
    classifyDefault(`'${"''".repeat(5_000)}x`, col("text"));
    classifyDefault("1".repeat(1_000) + "e", col("integer"));
    expect(performance.now() - start).toBeLessThan(50);
  });
});
