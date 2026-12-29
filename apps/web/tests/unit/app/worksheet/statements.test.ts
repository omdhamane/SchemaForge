/** Feature 019 (FR-006, FR-007): statement splitting and the statement at the cursor. */
import { describe, expect, it } from "vitest";
import { splitStatements, statementAt } from "@/app/worksheet/statements";

describe("splitStatements", () => {
  it("splits on semicolons and keeps offsets", () => {
    const sql = "SELECT 1;\n\nSELECT 2;";
    const list = splitStatements(sql);
    expect(list.map((s) => s.text)).toEqual(["SELECT 1;", "SELECT 2;"]);
    expect(sql.slice(list[1]!.from, list[1]!.to)).toBe("SELECT 2;");
  });

  it("ignores semicolons in strings, identifiers, dollar quotes and comments", () => {
    const sql = `SELECT 'a;b', "x;y" FROM t; -- c;d\nSELECT $f$;$f$ /* e;f */;`;
    expect(splitStatements(sql).map((s) => s.text)).toEqual([
      `SELECT 'a;b', "x;y" FROM t;`,
      "SELECT $f$;$f$ /* e;f */;",
    ]);
  });

  it("drops blank and comment-only pieces, and keeps a last statement without a semicolon", () => {
    expect(splitStatements("  ; -- only\n SELECT 3 ").map((s) => s.text)).toEqual([
      ";",
      "SELECT 3",
    ]);
    expect(splitStatements("-- nothing\n/* here */")).toEqual([]);
  });

  it("handles doubled quotes inside strings", () => {
    expect(splitStatements("SELECT 'it''s;'; SELECT 2").map((s) => s.text)).toEqual([
      "SELECT 'it''s;';",
      "SELECT 2",
    ]);
  });
});

describe("statementAt", () => {
  const sql = "SELECT 1;\n\nSELECT 2;\n";
  const list = splitStatements(sql);
  it("picks the statement containing the cursor", () => {
    expect(statementAt(list, 3)?.text).toBe("SELECT 1;");
    expect(statementAt(list, 14)?.text).toBe("SELECT 2;");
  });
  it("between statements, picks the one before", () => {
    expect(statementAt(list, 10)?.text).toBe("SELECT 1;");
    expect(statementAt(list, sql.length)?.text).toBe("SELECT 2;");
  });
  it("before the first, picks the first; none in an empty list", () => {
    expect(statementAt(splitStatements("  SELECT 1"), 0)?.text).toBe("SELECT 1");
    expect(statementAt([], 0)).toBeNull();
  });
});
