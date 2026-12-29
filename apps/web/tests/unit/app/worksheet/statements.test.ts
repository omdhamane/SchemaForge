/**
 * SQL Worksheet text helpers: statements split lexically (strings, quoted identifiers, dollar
 * quotes, comments), the statement at the cursor, the run target and identifier quoting.
 */
import { describe, expect, it } from "vitest";
import {
  quoteIdent,
  runTarget,
  selectFrom,
  splitStatements,
  statementAt,
} from "@/app/worksheet/statements";

const texts = (doc: string) => splitStatements(doc).map((s) => s.text);

describe("splitStatements", () => {
  it("splits on semicolons and trims, dropping empty and comment-only parts", () => {
    expect(texts("SELECT 1;\n\n  SELECT 2 ;;\n-- just a comment\n;SELECT 3")).toEqual([
      "SELECT 1",
      "SELECT 2",
      "SELECT 3",
    ]);
  });

  it("ignores semicolons in strings, identifiers, dollar quotes and comments", () => {
    const doc = [
      "SELECT 'a;b', \"x;y\", E'it\\'s;' FROM t; -- c;d",
      "SELECT $$;$$, $tag$ ; $tag$ /* ; /* nested ; */ ; */ FROM u;",
      "SELECT 'it''s; fine'",
    ].join("\n");
    expect(texts(doc)).toEqual([
      "SELECT 'a;b', \"x;y\", E'it\\'s;' FROM t",
      "-- c;d\nSELECT $$;$$, $tag$ ; $tag$ /* ; /* nested ; */ ; */ FROM u",
      "SELECT 'it''s; fine'",
    ]);
  });

  it("keeps offsets into the document", () => {
    const doc = "SELECT 1;\n  SELECT 2;";
    const [, second] = splitStatements(doc);
    expect(second).toMatchObject({ from: 12, to: 20, end: 21 });
    expect(doc.slice(second!.from, second!.to)).toBe("SELECT 2");
  });

  it("treats $1 as a parameter, not a dollar quote", () => {
    expect(texts("SELECT $1; SELECT 2")).toEqual(["SELECT $1", "SELECT 2"]);
  });
});

describe("statementAt and runTarget", () => {
  const doc = "SELECT 1;\n\nSELECT 2;\n";
  const list = splitStatements(doc);

  it("finds the statement holding the cursor, or the one just before it", () => {
    expect(statementAt(list, 3)?.text).toBe("SELECT 1");
    expect(statementAt(list, 9)?.text).toBe("SELECT 1");
    expect(statementAt(list, 10)?.text).toBe("SELECT 1");
    expect(statementAt(list, 14)?.text).toBe("SELECT 2");
    expect(statementAt(list, doc.length)?.text).toBe("SELECT 2");
    expect(statementAt([], 0)).toBeNull();
  });

  it("runs the selection when there is one, else the statement at the cursor", () => {
    expect(runTarget(doc, { from: 11, to: 19 })).toEqual({ sql: "SELECT 2", from: 11 });
    expect(runTarget(doc, { from: 10, to: 19 })).toEqual({ sql: "SELECT 2", from: 11 });
    expect(runTarget(doc, { from: 2, to: 2 })).toEqual({ sql: "SELECT 1", from: 0 });
    expect(runTarget("  ", { from: 0, to: 0 })).toEqual({ sql: "", from: 0 });
  });
});

describe("quoteIdent and selectFrom", () => {
  it("quotes only when needed", () => {
    expect(quoteIdent("person")).toBe("person");
    expect(quoteIdent("order")).toBe('"order"');
    expect(quoteIdent("OrderLine")).toBe('"OrderLine"');
    expect(quoteIdent('we"ird')).toBe('"we""ird"');
  });

  it("builds the double-click query", () => {
    expect(selectFrom("person")).toBe("SELECT * FROM person LIMIT 100");
    expect(selectFrom("user")).toBe('SELECT * FROM "user" LIMIT 100');
  });
});
