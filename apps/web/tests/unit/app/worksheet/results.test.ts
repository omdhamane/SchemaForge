/**
 * SQL Worksheet result helpers: type families, sorting the loaded rows (NULL last, numbers as
 * numbers), column stats and CSV (quoting, NULL, formula guard).
 */
import { describe, expect, it } from "vitest";
import { columnStats, rowText, sortOrder, toCsv, typeFamily } from "@/app/worksheet/results";

describe("typeFamily", () => {
  it.each([
    ["integer", "number"],
    ["numeric(10,2)", "number"],
    ["double precision", "number"],
    ["character varying", "text"],
    ["text", "text"],
    ["boolean", "boolean"],
    ["timestamp with time zone", "date"],
    ["date", "date"],
    ["time without time zone", "time"],
    ["interval", "time"],
    ["jsonb", "json"],
    ["uuid", "uuid"],
    ["bytea", "binary"],
    ["integer[]", "array"],
    ["tsvector", "other"],
  ])("%s → %s", (type, family) => {
    expect(typeFamily(type)).toBe(family);
  });
});

describe("sortOrder", () => {
  const rows = [["10"], [null], ["9"], ["-1"], ["10"]];

  it("sorts numbers numerically, stable, NULL last in both directions", () => {
    expect(sortOrder(rows, 0, "number", "ascending")).toEqual([3, 2, 0, 4, 1]);
    expect(sortOrder(rows, 0, "number", "descending")).toEqual([0, 4, 2, 3, 1]);
  });

  it("sorts text by code point", () => {
    expect(sortOrder([["b"], ["B"], ["a"]], 0, "text", "ascending")).toEqual([1, 2, 0]);
  });
});

describe("columnStats", () => {
  it("counts nulls and distinct values, and finds min, max, mean and the top values", () => {
    const stats = columnStats([["2"], ["10"], [null], ["2"]], 0, "number");
    expect(stats).toEqual({
      count: 4,
      nulls: 1,
      distinct: 2,
      min: "2",
      max: "10",
      mean: 14 / 3,
      top: [
        { value: "2", count: 2 },
        { value: "10", count: 1 },
      ],
    });
    expect(columnStats([["x"]], 0, "text").mean).toBeNull();
  });
});

describe("toCsv and rowText", () => {
  const columns = [
    { name: "id", type: "integer" },
    { name: "note", type: "text" },
  ];

  it("quotes where needed, writes NULL as empty and guards formulas", () => {
    const csv = toCsv(columns, [
      ["-5", 'say "hi", ok'],
      ["2", null],
      ["3", "=SUM(A1)"],
      ["4", "line\nbreak"],
    ]);
    expect(csv).toBe('id,note\r\n-5,"say ""hi"", ok"\r\n2,\r\n3,\'=SUM(A1)\r\n4,"line\nbreak"\r\n');
  });

  it("follows the display order when given", () => {
    expect(
      toCsv(
        columns,
        [
          ["1", "a"],
          ["2", "b"],
        ],
        [1, 0],
      ),
    ).toBe("id,note\r\n2,b\r\n1,a\r\n");
  });

  it("copies a row as tab-separated text", () => {
    expect(rowText(["1", null, "x"])).toBe("1\t\tx");
  });
});
