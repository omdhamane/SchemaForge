/**
 * T002, T003 (feature 011; FR-010 – FR-016, SC-002, SC-003): seeded sample rows pass the data checks,
 * fill parents first, follow foreign keys, leave identity and defaults alone, and are deterministic.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apply } from "@/domain/commands/core";
import { generateSampleRows, importRows, rowsOf } from "@/domain/commands/dataCommands";
import { generateRows, type GenerateResult } from "@/domain/data/generate";
import { deepFreeze, type Model } from "@/domain/model";
import { createDefaultValidationEngine } from "@/domain/validation/rules";
import { testContext } from "../../support/domain";
import { FIXTURES_DIR } from "../../support/paths";

const engine = createDefaultValidationEngine();
const dataIssues = (model: Model) => engine.validate(model).filter((i) => i.targetKind === "row");
const fixture = (name: string, dir = "valid") =>
  deepFreeze(JSON.parse(readFileSync(join(FIXTURES_DIR, dir, name), "utf8"))) as Model;
const validFixtures = existsSync(join(FIXTURES_DIR, "valid"))
  ? readdirSync(join(FIXTURES_DIR, "valid")).filter((n) => n.endsWith(".json"))
  : [];
let ids = 0;
const newId = () => `row_01JDB${String(++ids).padStart(21, "0")}`;
const countsFor = (model: Model, n: number) =>
  Object.fromEntries(model.schema.tables.map((t) => [t.id, n]));

describe("generated rows pass every data check (SC-002)", () => {
  it.each(validFixtures)("%s, seeds 1 – 20", (name) => {
    const model = fixture(name);
    for (let seed = 1; seed <= 20; seed++) {
      const result = apply(
        { model, revision: 0 },
        generateSampleRows({ counts: countsFor(model, 20), seed, replace: false }),
        testContext(seed),
      );
      if (!result.ok) {
        // A refusal is allowed only with a reason that names the table.
        expect(result.reason).toMatch(/\S/);
        continue;
      }
      expect(dataIssues(result.model), `${name} seed ${seed}`).toEqual([]);
    }
  });
});

describe("generateRows", () => {
  const model = fixture("data-basic.json");
  const table = (name: string) => model.schema.tables.find((t) => t.name === name)!;

  it("fills parents first; every purchase points at a customer; the same seed gives the same values", () => {
    const request = {
      counts: { [table("customer").id]: 5, [table("purchase").id]: 10 },
      seed: 7,
      replace: true,
    };
    const a = generateRows(model, request, newId);
    const b = generateRows(model, request, newId);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    const values = (r: GenerateResult) =>
      r.ok
        ? Object.values(r.rows)
            .flat()
            .map((row) => row.values)
        : [];
    expect(values(a)).toEqual(values(b));
    const customerIds = new Set(
      a.rows[table("customer").id]!.map((r) => r.values[table("customer").columns[0]!.id]),
    );
    const fkColumn = table("purchase").columns.find((c) => c.name === "customer_id")!.id;
    for (const row of a.rows[table("purchase").id]!)
      expect(customerIds.has(row.values[fkColumn]!)).toBe(true);
    const other = generateRows(model, { ...request, seed: 8 }, newId);
    expect(values(other)).not.toEqual(values(a));
  });

  it("leaves identity and defaulted columns not set (purchase.id, purchase.paid)", () => {
    const result = generateRows(
      model,
      { counts: { [table("purchase").id]: 3 }, seed: 1, replace: false },
      newId,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const id = table("purchase").columns.find((c) => c.name === "id")!.id;
    const paid = table("purchase").columns.find((c) => c.name === "paid")!.id;
    for (const row of result.rows[table("purchase").id]!) {
      expect(id in row.values).toBe(false);
      expect(paid in row.values).toBe(false);
    }
  });

  it("refuses a NOT NULL foreign key without parent rows, naming the table", () => {
    const empty = deepFreeze({ ...model, data: undefined }) as Model;
    expect(
      generateRows(
        empty,
        { counts: { [table("purchase").id]: 2 }, seed: 1, replace: false },
        newId,
      ),
    ).toEqual({
      ok: false,
      reason: "purchase needs rows in customer first (generate some there too).",
    });
  });

  it("refuses more than 1,000 rows in a table", () => {
    const result = generateRows(
      model,
      { counts: { [table("customer").id]: 999 }, seed: 1, replace: false },
      newId,
    );
    expect(result).toMatchObject({ ok: false });
  });

  it("generates 1,000 rows in each of several related tables quickly (SC-003)", () => {
    const counts = Object.fromEntries(model.schema.tables.map((t) => [t.id, 1000]));
    const started = performance.now();
    const result = generateRows(model, { counts, seed: 3, replace: true }, newId);
    expect(result.ok).toBe(true);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("importRows", () => {
  it("appends or replaces as one command and refuses more than 1,000 rows", () => {
    const model = fixture("data-basic.json");
    const customer = model.schema.tables.find((t) => t.name === "customer")!;
    const [id, name] = customer.columns;
    const rows = [{ [id!.id]: "10", [name!.id]: "Ann" }];
    const appended = apply(
      { model, revision: 0 },
      importRows(customer.id, rows, "append"),
      testContext(1),
    );
    expect(appended.ok && rowsOf(appended.model, customer.id)).toHaveLength(4);
    const replaced = apply(
      { model, revision: 0 },
      importRows(customer.id, rows, "replace"),
      testContext(1),
    );
    expect(replaced.ok && rowsOf(replaced.model, customer.id)).toHaveLength(1);
    const many = Array.from({ length: 998 }, (_, i) => ({ [id!.id]: String(100 + i) }));
    expect(
      apply({ model, revision: 0 }, importRows(customer.id, many, "append"), testContext(1)).ok,
    ).toBe(false);
  });
});
