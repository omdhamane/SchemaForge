/**
 * SF-V004 ignores letter case (feature 009, FR-001 – FR-003, ADR-0015): it still flags reserved
 * keywords (in any case) and names with characters outside ASCII letters, digits, `_` and `$`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Model } from "@/domain/model";
import { createDefaultValidationEngine } from "@/domain/validation/rules";
import { FIXTURES_DIR } from "../../support/paths";

const engine = createDefaultValidationEngine();

function withTableName(name: string): Model {
  const model = JSON.parse(readFileSync(join(FIXTURES_DIR, "valid/minimal.json"), "utf8")) as Model;
  const [table] = model.schema.tables;
  return { ...model, schema: { ...model.schema, tables: [{ ...table!, name }] } };
}

const v004 = (name: string) =>
  engine
    .validate(withTableName(name))
    .filter((i) => i.code === "SF-V004")
    .map((i) => i.message);

describe("SF-V004 and letter case", () => {
  it.each(["Customer", "firstName", "ORDER_LINE", "_Tmp$1"])("accepts %s", (name) => {
    expect(v004(name)).toEqual([]);
  });

  it.each(["Order", "USER", "select"])("flags the reserved word %s", (name) => {
    expect(v004(name)).toEqual([`Table name "${name}" is a reserved word and must be quoted`]);
  });

  it.each(["unit price", "2fa", "Café", "$amount", "price-eur"])("flags %s", (name) => {
    expect(v004(name)).toEqual([`Table name "${name}" needs quoting (use letters, digits, _)`]);
  });
});
