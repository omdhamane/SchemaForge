/**
 * Feature 010 (T008, T010, T011, T017; FR-001 – FR-003, FR-014 – FR-016, SC-004): values, paste
 * parsing, data commands, serialization of rows, and the checks' speed.
 */
import { describe, expect, it } from "vitest";
import { addColumn, deleteColumn } from "@/domain/commands/columnCommands";
import {
  addRow,
  deleteRows,
  MAX_ROWS,
  pasteCells,
  rowsOf,
  setCell,
  TOO_MANY_ROWS,
} from "@/domain/commands/dataCommands";
import { createTable, deleteTable } from "@/domain/commands/tableCommands";
import { checkValue, valueKey } from "@/domain/data/values";
import { parseTsv } from "@/domain/data/tsv";
import { deepFreeze, emptyModel, type Column, type Model } from "@/domain/model";
import { safeParse } from "@/domain/serialization/parse";
import { serialize } from "@/domain/serialization/serialize";
import { createDefaultValidationEngine } from "@/domain/validation/rules";
import { applyOk, applyRejected, columnId, tableNamed, testContext } from "../../support/domain";

const column = (dataType: Column["dataType"], extra: Partial<Column> = {}): Column => ({
  id: "col_01JDA000000000000000000001",
  name: "c",
  dataType,
  length: null,
  precision: null,
  scale: null,
  nullable: true,
  default: null,
  identity: false,
  ...extra,
});

describe("values (data-checks.md §1, §2; same cases as the engine's tests)", () => {
  it.each([
    ["smallint", {}, "32768", "SF-V101"],
    ["bigint", {}, "-9223372036854775808", null],
    ["numeric", { precision: 3, scale: 1 }, "100", "SF-V103"],
    ["numeric", { precision: 3, scale: 1 }, "-.50", null],
    ["real", {}, "1e-40", "SF-V101"],
    ["double precision", {}, "1e309", "SF-V101"],
    ["boolean", {}, "yes", "SF-V101"],
    ["char", {}, "ab", "SF-V102"],
    ["text", {}, "a\u0000b", "SF-V101"],
    ["date", {}, "2023-02-29", "SF-V101"],
    ["time", {}, "24:00", null],
    ["timestamptz", {}, "2026-12-08 10:00", "SF-V101"],
    ["timestamptz", {}, "2026-12-08 10:00+05:30", null],
    ["interval", {}, "PT", "SF-V101"],
    ["json", {}, "NaN", "SF-V101"],
    ["jsonb", {}, '"\\u0000"', "SF-V101"],
    ["bytea", {}, "\\xabc", "SF-V101"],
  ] as const)("%s %j %j → %s", (type, extra, value, expected) => {
    expect(checkValue(column(type, extra), value)).toBe(expected);
  });

  it.each([
    ["numeric", "1.50", "+1.5"],
    ["double precision", "-0", "0"],
    ["char", "ab ", "ab"],
    ["timestamp", "2026-12-08 24:00", "2026-12-09T00:00:00"],
    ["timestamptz", "2026-12-08 00:30+01", "2026-12-07T23:30:00Z"],
    ["interval", "P1D", "PT24H"],
  ] as const)("%s: %j equals %j", (type, a, b) => {
    expect(valueKey(column(type), a)).toBe(valueKey(column(type), b));
  });
});

describe("parseTsv (data-grid.md §4)", () => {
  it("splits rows and fields; empty fields are NULL; a trailing line break is ignored", () => {
    expect(parseTsv("1\tAnn\n2\t\r\n")).toEqual([
      ["1", "Ann"],
      ["2", null],
    ]);
  });

  it("reads Excel quoting: tabs, line breaks and doubled quotes inside a quoted field", () => {
    expect(parseTsv('"a\tb"\t"say ""hi"""\n"line\nbreak"\t""')).toEqual([
      ["a\tb", 'say "hi"'],
      ["line\nbreak", ""],
    ]);
  });

  it("keeps the text NULL as text", () => {
    expect(parseTsv("NULL")).toEqual([["NULL"]]);
  });
});

function people(): { model: Model; tableId: string; id: string; name: string } {
  const ctx = testContext(3);
  let model = applyOk(emptyModel(), createTable({ name: "person" }), ctx);
  const tableId = tableNamed(model, "person").id;
  model = applyOk(model, addColumn(tableId, { name: "id", dataType: "integer" }), ctx);
  model = applyOk(model, addColumn(tableId, { name: "name", dataType: "varchar" }), ctx);
  const table = tableNamed(model, "person");
  return { model, tableId, id: columnId(table, "id"), name: columnId(table, "name") };
}

describe("data commands (FR-001 – FR-003, FR-015, FR-016)", () => {
  it("adds, edits, sets NULL and default, deletes; no rows means no data section", () => {
    const ctx = testContext(5);
    const { model, tableId, id, name } = people();
    let next = applyOk(model, addRow(tableId), ctx);
    const rowId = rowsOf(next, tableId)[0]!.id;
    expect(rowId).toMatch(/^row_[0-9A-HJKMNP-TV-Z]{26}$/);
    next = applyOk(next, setCell(tableId, rowId, id, "1"), ctx);
    next = applyOk(next, setCell(tableId, rowId, name, null), ctx);
    expect(rowsOf(next, tableId)[0]!.values).toEqual({ [id]: "1", [name]: null });
    next = applyOk(next, setCell(tableId, rowId, name, undefined), ctx);
    expect(rowsOf(next, tableId)[0]!.values).toEqual({ [id]: "1" });
    next = applyOk(next, deleteRows(tableId, [rowId]), ctx);
    expect(next.data).toBeUndefined();
  });

  it("refuses the 1,001st row", () => {
    const ctx = testContext(6);
    const { model, tableId } = people();
    const rows = Array.from({ length: MAX_ROWS }, (_, n) => ({
      id: `row_01JDA${String(n).padStart(21, "0")}`,
      values: {},
    }));
    const full = deepFreeze({ ...model, data: { tables: { [tableId]: { rows } } } }) as Model;
    expect(applyRejected(full, addRow(tableId), ctx)).toBe(TOO_MANY_ROWS);
  });

  it("pastes a block from a cell, adding rows and leaving out extra columns", () => {
    const ctx = testContext(7);
    const { model, tableId, id, name } = people();
    const one = applyOk(model, addRow(tableId), ctx);
    const pasted = applyOk(
      one,
      pasteCells(tableId, 0, 0, [
        ["1", "Ann", "extra"],
        ["2", null],
      ]),
      ctx,
    );
    expect(rowsOf(pasted, tableId).map((r) => r.values)).toEqual([
      { [id]: "1", [name]: "Ann" },
      { [id]: "2", [name]: null },
    ]);
  });

  it("deleting a column or table removes its data in the same command (FR-003)", () => {
    const ctx = testContext(8);
    const { model, tableId, id, name } = people();
    let next = applyOk(model, pasteCells(tableId, 0, 0, [["1", "Ann"]]), ctx);
    next = applyOk(next, deleteColumn(name), ctx);
    expect(rowsOf(next, tableId)[0]!.values).toEqual({ [id]: "1" });
    next = applyOk(next, deleteTable(tableId), ctx);
    expect(next.data).toBeUndefined();
  });

  it("rows round-trip through the file; a model without rows is written as before", () => {
    const ctx = testContext(9);
    const { model, tableId } = people();
    expect(serialize(model)).not.toContain('"data"');
    const next = applyOk(model, pasteCells(tableId, 0, 0, [["1", "O'Brien"]]), ctx);
    const text = serialize(next);
    const parsed = safeParse(new TextEncoder().encode(text));
    expect(parsed.ok && serialize(parsed.model)).toBe(text);
  });
});

describe("check speed (SC-004)", () => {
  it("checks 1,000 rows × 20 columns in under 100 ms", () => {
    const ctx = testContext(10);
    let model = applyOk(emptyModel(), createTable({ name: "wide" }), ctx);
    const tableId = tableNamed(model, "wide").id;
    for (let c = 0; c < 20; c++) {
      model = applyOk(
        model,
        addColumn(tableId, { name: `c${c}`, dataType: c % 2 ? "integer" : "varchar" }),
        ctx,
      );
    }
    const block = Array.from({ length: MAX_ROWS }, (_, r) =>
      Array.from({ length: 20 }, (_, c) => (c % 2 ? String(r * 20 + c) : `v${r}-${c}`)),
    );
    model = applyOk(model, pasteCells(tableId, 0, 0, block), ctx);
    const engine = createDefaultValidationEngine();
    engine.validate(model); // warm up
    const fresh = deepFreeze({ ...model }) as Model; // a new object: no cached result
    const started = performance.now();
    const issues = engine.validate(fresh);
    const elapsed = performance.now() - started;
    expect(issues.filter((i) => i.targetKind === "row")).toEqual([]);
    expect(elapsed).toBeLessThan(100);
  });
});
