/** SF-V006: names containing U+0000 (feature 003, research R14; validation-rules.md). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Model } from "@/domain/model";
import { createDefaultValidationEngine } from "@/domain/validation/rules";
import { FIXTURES_DIR } from "../../support/paths";

const NUL = String.fromCharCode(0);
const engine = createDefaultValidationEngine();

function minimal(): Model {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, "valid/minimal.json"), "utf8")) as Model;
}

function withTableName(name: string): Model {
  const model = minimal();
  const [table] = model.schema.tables;
  return {
    ...model,
    schema: { ...model.schema, tables: [{ ...table!, name }] },
  };
}

const codes = (model: Model) => engine.validate(model).map((i) => `${i.code} ${i.targetKind}`);

describe("SF-V006", () => {
  it("is an error on a name containing NUL, instead of the quoting warning", () => {
    expect(codes(withTableName(`cust${NUL}omer`))).toEqual(["SF-V006 table"]);
  });

  it("is reported together with SF-V003 when the name is also too long", () => {
    expect(codes(withTableName(`${"a".repeat(70)}${NUL}`)).sort()).toEqual(
      ["SF-V003 table", "SF-V006 table"].sort(),
    );
  });

  it("applies to explicit constraint names, not to null (derived) ones", () => {
    const model = minimal();
    const [table] = model.schema.tables;
    const named = {
      ...model,
      schema: {
        ...model.schema,
        tables: [{ ...table!, primaryKey: { ...table!.primaryKey!, name: `pk${NUL}` } }],
      },
    };
    expect(codes(named)).toEqual(["SF-V006 primaryKey"]);
    expect(codes(minimal())).toEqual([]);
  });

  it("is an error severity", () => {
    const [issue] = engine.validate(withTableName(NUL));
    expect(issue?.severity).toBe("error");
  });
});
