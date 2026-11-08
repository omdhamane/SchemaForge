/**
 * T069 — round trip (FR-083, SC-002): serialize(parse(serialize(m))) === serialize(m), for random
 * models including work-in-progress (semantically invalid) ones, element IDs, and any Unicode.
 * Generated models have a layout entry for every table, as every editor model does; opening a file
 * auto-places tables without one, which is a one-time normalization.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DATA_TYPES } from "@/domain/dataTypes";
import type { Column, ForeignKey, Model, Table } from "@/domain/model";
import { safeParse } from "@/domain/serialization/parse";
import { serialize } from "@/domain/serialization/serialize";
import { FIXTURES_DIR } from "../../support/paths";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const idOf = (kind: string, n: number) => {
  let body = "";
  for (let i = 0, v = n; i < 26; i++, v = Math.floor(v / 32))
    body = (CROCKFORD[v % 32] as string) + body;
  return `${kind}_${body}`;
};

const name = fc.string({ unit: "grapheme", maxLength: 40 }).filter((s) => s.length <= 200);
const optionalName = fc.option(fc.string({ maxLength: 30 }), { nil: null });
const smallInt = fc.option(fc.integer({ min: 1, max: 1000 }), { nil: null });
const action = fc.constantFrom<ForeignKey["onDelete"]>(
  "NO ACTION",
  "RESTRICT",
  "CASCADE",
  "SET NULL",
  "SET DEFAULT",
);

const modelArbitrary: fc.Arbitrary<Model> = fc
  .record({
    tables: fc.array(
      fc.record({
        name,
        columns: fc.array(
          fc.record({
            name,
            dataType: fc.constantFrom(...DATA_TYPES),
            length: smallInt,
            precision: smallInt,
            scale: fc.option(fc.integer({ min: 0, max: 1000 }), { nil: null }),
            nullable: fc.boolean(),
            default: fc.option(fc.string({ maxLength: 50 }), { nil: null }),
            identity: fc.boolean(),
          }),
          { maxLength: 6 },
        ),
        pkName: optionalName,
        pk: fc.array(fc.nat(), { maxLength: 3 }),
        uqs: fc.array(
          fc.record({
            name: optionalName,
            cols: fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
          }),
          { maxLength: 2 },
        ),
        idxs: fc.array(
          fc.record({
            name: optionalName,
            cols: fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
            unique: fc.boolean(),
          }),
          { maxLength: 2 },
        ),
        x: fc.integer({ min: -200, max: 200 }),
        y: fc.integer({ min: -200, max: 200 }),
      }),
      { maxLength: 5 },
    ),
    fks: fc.array(
      fc.record({
        child: fc.nat(),
        parent: fc.nat(),
        c: fc.nat(),
        p: fc.nat(),
        name: optionalName,
        onDelete: action,
        onUpdate: action,
      }),
      { maxLength: 4 },
    ),
    viewport: fc.record({
      x: fc.integer({ min: -5000, max: 5000 }),
      y: fc.integer({ min: -5000, max: 5000 }),
      zoomPercent: fc.integer({ min: 10, max: 400 }),
    }),
  })
  .map(({ tables: specs, fks, viewport }) => {
    let n = 1_000;
    const next = (kind: string) => idOf(kind, n++);
    const tables: Table[] = specs.map((spec) => {
      const columns: Column[] = spec.columns.map((c) => ({ id: next("col"), ...c }));
      const pick = (indexes: number[]) =>
        indexes.flatMap((i) =>
          columns.length ? [(columns[i % columns.length] as Column).id] : [],
        );
      const list = (ids: string[]) => ids as [string, ...string[]];
      const pk = pick(spec.pk);
      return {
        id: next("tbl"),
        name: spec.name,
        columns,
        primaryKey: pk.length ? { id: next("pk"), name: spec.pkName, columnIds: list(pk) } : null,
        uniqueConstraints: columns.length
          ? spec.uqs.map((u) => ({ id: next("uq"), name: u.name, columnIds: list(pick(u.cols)) }))
          : [],
        indexes: columns.length
          ? spec.idxs.map((i) => ({
              id: next("idx"),
              name: i.name,
              columnIds: list(pick(i.cols)),
              unique: i.unique,
            }))
          : [],
      };
    });
    const withColumns = tables.filter((t) => t.columns.length > 0);
    const foreignKeys: ForeignKey[] = withColumns.length
      ? fks.map((f) => {
          const child = withColumns[f.child % withColumns.length] as Table;
          const parent = withColumns[f.parent % withColumns.length] as Table;
          return {
            id: next("fk"),
            name: f.name,
            childTableId: child.id,
            childColumnIds: [(child.columns[f.c % child.columns.length] as Column).id],
            parentTableId: parent.id,
            parentColumnIds: [(parent.columns[f.p % parent.columns.length] as Column).id],
            onDelete: f.onDelete,
            onUpdate: f.onUpdate,
          };
        })
      : [];
    const positions = Object.fromEntries(
      tables.map((t, i) => [t.id, { x: (specs[i]?.x ?? 0) * 16, y: (specs[i]?.y ?? 0) * 16 }]),
    );
    return {
      formatVersion: 1,
      dialect: "postgresql",
      schema: { tables, foreignKeys },
      layout: { tables: positions, viewport },
    } as Model;
  });

const encoder = new TextEncoder();

function reopen(text: string): Model {
  const result = safeParse(encoder.encode(text));
  if (!result.ok) throw new Error(result.message);
  return result.model;
}

describe("round trip", () => {
  it("serialize(parse(serialize(m))) === serialize(m) for random models", () => {
    fc.assert(
      fc.property(modelArbitrary, (model) => {
        const once = serialize(model);
        expect(serialize(reopen(once))).toBe(once);
      }),
      { numRuns: 300 },
    );
  });

  it.each(
    readdirSync(join(FIXTURES_DIR, "valid"))
      .filter((f) => f.endsWith(".json"))
      .sort(),
  )("holds for valid/%s", (file) => {
    const text = readFileSync(join(FIXTURES_DIR, "valid", file), "utf8");
    expect(serialize(reopen(text))).toBe(text);
  });

  it("preserves every element ID", () => {
    fc.assert(
      fc.property(modelArbitrary, (model) => {
        const ids = (m: Model) =>
          JSON.stringify(m.schema, (key, value: unknown) => value)
            .match(/"(tbl|col|pk|uq|idx|fk)_[0-9A-Z]{26}"/g)
            ?.sort() ?? [];
        expect(ids(reopen(serialize(model)))).toEqual(ids(model));
      }),
      { numRuns: 100 },
    );
  });
});
