/** T026 — validation engine (FR-070–FR-073, contracts/validation-rules.md). */
import { describe, expect, it } from "vitest";
import { emptyModel, type Model } from "@/domain/model";
import {
  createValidationEngine,
  summarize,
  type Issue,
  type Rule,
} from "@/domain/validation/engine";

const T1 = "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E";
const T2 = "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8Z";

const rule = (
  code: string,
  severity: Rule["severity"],
  hits: Array<Omit<Issue, "code" | "severity">>,
): Rule => ({ code, severity, check: () => hits });

describe("rule registry", () => {
  it("registers rules by code and rejects duplicate codes", () => {
    const engine = createValidationEngine();
    engine.register(rule("SF-V011", "warning", []));
    expect(engine.codes()).toEqual(["SF-V011"]);
    expect(() => engine.register(rule("SF-V011", "warning", []))).toThrow(/already registered/);
  });

  it("rejects codes that do not match SF-Vnnn", () => {
    expect(() => createValidationEngine([rule("V11", "warning", [])])).toThrow(/SF-Vnnn/);
  });

  it("reports nothing for a model when no rule fires", () => {
    expect(createValidationEngine().validate(emptyModel())).toEqual([]);
  });
});

describe("issue shape and ordering", () => {
  it("returns { code, severity, targetKind, targetId, tableId, message }", () => {
    const engine = createValidationEngine([
      rule("SF-V012", "warning", [
        { targetKind: "table", targetId: T1, tableId: T1, message: "Table has no primary key" },
      ]),
    ]);
    expect(engine.validate(emptyModel())).toEqual([
      {
        code: "SF-V012",
        severity: "warning",
        targetKind: "table",
        targetId: T1,
        tableId: T1,
        message: "Table has no primary key",
      },
    ]);
  });

  it("orders by severity (errors first), then tableId, then code, then targetId", () => {
    const engine = createValidationEngine([
      rule("SF-V012", "warning", [
        { targetKind: "table", targetId: T1, tableId: T1, message: "w1" },
      ]),
      rule("SF-V010", "error", [
        { targetKind: "column", targetId: "col_B", tableId: T2, message: "e3" },
        { targetKind: "column", targetId: "col_A", tableId: T2, message: "e2" },
      ]),
      rule("SF-V020", "error", [
        { targetKind: "column", targetId: "col_Z", tableId: T1, message: "e1" },
      ]),
      rule("SF-V002", "error", [
        { targetKind: "column", targetId: "col_Y", tableId: T2, message: "e0" },
      ]),
    ]);
    expect(engine.validate(emptyModel()).map((i) => i.message)).toEqual([
      "e1", // error, T1
      "e0", // error, T2, SF-V002
      "e2", // error, T2, SF-V010, col_A
      "e3", // error, T2, SF-V010, col_B
      "w1", // warning
    ]);
  });
});

describe("SF-V090 gating", () => {
  it("skips other rules on an element that has a dangling reference", () => {
    const fk = "fk_01JC8Q4Z6N7Y5V3K2M1H0G9F8H";
    const engine = createValidationEngine([
      rule("SF-V062", "error", [
        { targetKind: "foreignKey", targetId: fk, tableId: T1, message: "type" },
      ]),
      rule("SF-V090", "error", [
        { targetKind: "foreignKey", targetId: fk, tableId: T1, message: "dangling" },
      ]),
      rule("SF-V012", "warning", [
        { targetKind: "table", targetId: T1, tableId: T1, message: "no pk" },
      ]),
    ]);
    expect(engine.validate(emptyModel()).map((i) => i.code)).toEqual(["SF-V090", "SF-V012"]);
  });

  it("passes the IDs already flagged by SF-V090 to later rules", () => {
    const seen: string[][] = [];
    const engine = createValidationEngine([
      {
        code: "SF-V090",
        severity: "error",
        check: () => [{ targetKind: "index", targetId: "idx_X", tableId: T1, message: "" }],
      },
      {
        code: "SF-V051",
        severity: "warning",
        check: (_m, ctx) => (seen.push([...ctx.brokenIds]), []),
      },
    ]);
    engine.validate(emptyModel());
    expect(seen).toEqual([["idx_X"]]);
  });
});

describe("memoization", () => {
  it("re-runs rules only for a different model object (immutable models = one per revision)", () => {
    let calls = 0;
    const engine = createValidationEngine([
      { code: "SF-V011", severity: "warning", check: () => (calls++, []) },
    ]);
    const a: Model = emptyModel();
    engine.validate(a);
    engine.validate(a);
    expect(calls).toBe(1);
    engine.validate(emptyModel());
    expect(calls).toBe(2);
  });
});

describe("summarize", () => {
  const issue = (severity: Issue["severity"]): Issue => ({
    code: "SF-V001",
    severity,
    targetKind: "table",
    targetId: T1,
    tableId: T1,
    message: "",
  });

  it('reads "Valid" iff there are no issues', () => {
    expect(summarize([])).toEqual({ errors: 0, warnings: 0, valid: true, label: "Valid" });
  });

  it('reads "N errors, M warnings" otherwise, with correct singulars', () => {
    expect(summarize([issue("error"), issue("error"), issue("warning")]).label).toBe(
      "2 errors, 1 warning",
    );
    expect(summarize([issue("warning")])).toEqual({
      errors: 0,
      warnings: 1,
      valid: false,
      label: "0 errors, 1 warning",
    });
    expect(summarize([issue("error")]).label).toBe("1 error, 0 warnings");
  });
});
