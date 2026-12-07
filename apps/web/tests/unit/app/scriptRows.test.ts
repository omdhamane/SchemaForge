/** Feature 010 (T025, FR-042): a sandbox error line → the row its INSERT came from. */
import { describe, expect, it } from "vitest";
import { placeOfRow, rowIdForLine } from "@/app/data/scriptRows";
import { emptyModel, type Model } from "@/domain/model";

const ROW_1 = "row_01JDA000000000000000000001";
const ROW_2 = "row_01JDA000000000000000000002";
const SCRIPT = [
  "CREATE TABLE t (",
  "    id integer NOT NULL",
  ");",
  "",
  `-- Row ${ROW_1}`,
  "INSERT INTO t (id) VALUES ('1');",
  "",
  `-- Row ${ROW_2}`,
  "INSERT INTO t (id, note) VALUES ('2', 'line one",
  "line two');",
  "",
  "COMMIT;",
].join("\n");

describe("rowIdForLine", () => {
  it("finds the row of an INSERT, also on a continuation line", () => {
    expect(rowIdForLine(SCRIPT, 6)).toBe(ROW_1);
    expect(rowIdForLine(SCRIPT, 9)).toBe(ROW_2);
    expect(rowIdForLine(SCRIPT, 10)).toBe(ROW_2);
  });

  it("returns null for DDL, the comment line itself and COMMIT", () => {
    expect(rowIdForLine(SCRIPT, 2)).toBeNull();
    expect(rowIdForLine(SCRIPT, 5)).toBeNull();
    expect(rowIdForLine(SCRIPT, 12)).toBeNull();
  });
});

describe("placeOfRow", () => {
  it("names the table and the 1-based row number", () => {
    const base = emptyModel();
    const model = {
      ...base,
      schema: {
        tables: [
          {
            id: "tbl_01JDA000000000000000000001",
            name: "t",
            columns: [],
            primaryKey: null,
            uniqueConstraints: [],
            indexes: [],
          },
        ],
        foreignKeys: [],
      },
      data: {
        tables: {
          tbl_01JDA000000000000000000001: {
            rows: [
              { id: ROW_1, values: {} },
              { id: ROW_2, values: {} },
            ],
          },
        },
      },
    } as Model;
    expect(placeOfRow(model, ROW_2)).toEqual({
      tableId: "tbl_01JDA000000000000000000001",
      tableName: "t",
      row: 2,
    });
    expect(placeOfRow(model, "row_01JDA000000000000000000099")).toBeNull();
  });
});
