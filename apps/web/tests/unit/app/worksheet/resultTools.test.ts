/** Feature 019 (FR-009, FR-010): sorting, stats, CSV / TSV and the summary of loaded rows. */
import { describe, expect, it } from "vitest";
import {
  columnStats,
  resultSummary,
  sortRows,
  toCsv,
  toTsv,
  typeCategory,
} from "@/app/worksheet/resultTools";

const rows = [
  ["10", "b"],
  [null, "a"],
  ["9", null],
  ["10", "c"],
];

describe("result tools", () => {
  it("maps PostgreSQL types to icon categories", () => {
    expect(typeCategory("integer")).toBe("number");
    expect(typeCategory("character varying")).toBe("text");
    expect(typeCategory("timestamp with time zone")).toBe("time");
    expect(typeCategory("boolean")).toBe("boolean");
    expect(typeCategory("jsonb")).toBe("json");
    expect(typeCategory("point")).toBe("other");
  });

  it("sorts numbers numerically, NULLs last ascending, ties stable", () => {
    expect(sortRows(rows, 0, "ascending", "integer").map((r) => r[1])).toEqual([
      null,
      "b",
      "c",
      "a",
    ]);
    expect(sortRows(rows, 0, "descending", "integer").map((r) => r[0])).toEqual([
      null,
      "10",
      "10",
      "9",
    ]);
    expect(sortRows(rows, 1, "ascending", "text").map((r) => r[1])).toEqual(["a", "b", "c", null]);
  });

  it("computes stats of the loaded rows", () => {
    expect(columnStats(rows, 0, "integer")).toEqual({
      rows: 4,
      nulls: 1,
      distinct: 2,
      min: "9",
      max: "10",
    });
  });

  it("writes CSV with quoting and TSV with NULL", () => {
    expect(
      toCsv(
        {
          columns: [
            { name: "a", type: "text" },
            { name: "b", type: "text" },
          ],
        },
        [['x,"y"', null]],
      ),
    ).toBe('a,b\r\n"x,""y""",\r\n');
    expect(toTsv(["a\tb", null])).toBe("a b\tNULL");
  });

  it("the summary names truncation", () => {
    const result = {
      queryId: "q",
      columns: [],
      rows: [],
      rowCount: 2,
      truncated: "rows" as const,
      elapsedMs: 9,
    };
    expect(resultSummary(result, 10000, 5 * 1024 * 1024)).toBe(
      "2 rows · 9 ms. Only the first 10,000 rows are shown.",
    );
    expect(resultSummary({ ...result, truncated: "bytes" }, 10000, 5 * 1024 * 1024)).toMatch(
      /cut off at 5 MB/,
    );
  });
});
