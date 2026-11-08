/** T056 — foreign-key commands (FR-040–FR-046). */
import { describe, expect, it } from "vitest";
import { addColumn, renameColumn } from "@/domain/commands/columnCommands";
import {
  checkForeignKey,
  createForeignKey,
  deleteForeignKey,
  parentKeyCandidates,
  updateForeignKey,
  type NewForeignKey,
} from "@/domain/commands/fkCommands";
import { addIndex, addUniqueConstraint, setPrimaryKey } from "@/domain/commands/keyCommands";
import { createTable, renameTable } from "@/domain/commands/tableCommands";
import type { DataType } from "@/domain/dataTypes";
import { emptyModel, type Model } from "@/domain/model";
import { applyOk, applyRejected, columnId, tableNamed, testContext } from "../../support/domain";

const ctx = testContext();

/** parent(a, b) with PK (a, b) and UQ (code); child(x, y, z, label). */
function setup(childTypes: Partial<Record<"x" | "y" | "z", DataType>> = {}) {
  let m = applyOk(emptyModel(), createTable({ name: "parent" }), ctx);
  const parent = tableNamed(m, "parent").id;
  m = applyOk(m, addColumn(parent, { name: "a", dataType: "bigint" }), ctx);
  m = applyOk(m, addColumn(parent, { name: "b", dataType: "numeric" }), ctx);
  m = applyOk(m, addColumn(parent, { name: "code", dataType: "text" }), ctx);
  m = applyOk(m, addColumn(parent, { name: "note", dataType: "text" }), ctx);
  const p = tableNamed(m, "parent");
  m = applyOk(m, setPrimaryKey(parent, [columnId(p, "a"), columnId(p, "b")]), ctx);
  m = applyOk(m, addUniqueConstraint(parent, [columnId(p, "code")]), ctx);
  m = applyOk(m, createTable({ name: "child" }), ctx);
  const child = tableNamed(m, "child").id;
  m = applyOk(m, addColumn(child, { name: "x", dataType: childTypes.x ?? "bigint" }), ctx);
  m = applyOk(m, addColumn(child, { name: "y", dataType: childTypes.y ?? "decimal" }), ctx);
  m = applyOk(m, addColumn(child, { name: "z", dataType: childTypes.z ?? "text" }), ctx);
  return { m, parent, child };
}

const p = (m: Model, name: string) => columnId(tableNamed(m, "parent"), name);
const c = (m: Model, name: string) => columnId(tableNamed(m, "child"), name);

function fk(
  m: Model,
  child: string[],
  parent: string[],
  extra: Partial<NewForeignKey> = {},
): NewForeignKey {
  return {
    childTableId: tableNamed(m, "child").id,
    childColumnIds: child.map((n) => c(m, n)),
    parentTableId: tableNamed(m, "parent").id,
    parentColumnIds: parent.map((n) => p(m, n)),
    ...extra,
  };
}

describe("createForeignKey", () => {
  it("creates a composite FK with NO ACTION defaults; numeric and decimal are compatible (FR-042, FR-043)", () => {
    const { m } = setup();
    const after = applyOk(m, createForeignKey(fk(m, ["x", "y"], ["a", "b"])), ctx);
    expect(after.schema.foreignKeys).toEqual([
      {
        id: expect.stringMatching(/^fk_/),
        name: null,
        childTableId: tableNamed(m, "child").id,
        childColumnIds: [c(m, "x"), c(m, "y")],
        parentTableId: tableNamed(m, "parent").id,
        parentColumnIds: [p(m, "a"), p(m, "b")],
        onDelete: "NO ACTION",
        onUpdate: "NO ACTION",
      },
    ]);
  });

  it("matches the parent key by column set and pairs columns in the given order (FR-040)", () => {
    const { m } = setup({ x: "numeric", y: "bigint" });
    const after = applyOk(m, createForeignKey(fk(m, ["x", "y"], ["b", "a"])), ctx);
    expect(after.schema.foreignKeys[0]).toMatchObject({
      childColumnIds: [c(m, "x"), c(m, "y")],
      parentColumnIds: [p(m, "b"), p(m, "a")],
    });
  });

  it("accepts a unique constraint or a unique index as the target", () => {
    const { m } = setup();
    expect(
      applyOk(m, createForeignKey(fk(m, ["z"], ["code"])), ctx).schema.foreignKeys,
    ).toHaveLength(1);
    const withIndex = applyOk(
      m,
      addIndex(tableNamed(m, "parent").id, [p(m, "note")], { unique: true }),
      ctx,
    );
    expect(
      applyOk(withIndex, createForeignKey(fk(withIndex, ["z"], ["note"])), ctx).schema.foreignKeys,
    ).toHaveLength(1);
  });

  it("is blocked when column counts differ (SF-V060)", () => {
    const { m } = setup();
    expect(applyRejected(m, createForeignKey(fk(m, ["x"], ["a", "b"])), ctx)).toMatch(
      /number of columns/i,
    );
  });

  it("is blocked when the parent columns are not a primary key, unique constraint, or unique index (SF-V061)", () => {
    const { m } = setup();
    expect(applyRejected(m, createForeignKey(fk(m, ["z"], ["note"])), ctx)).toMatch(
      /primary key, a unique constraint, or a unique index/i,
    );
    expect(applyRejected(m, createForeignKey(fk(m, ["x"], ["a"])), ctx)).toMatch(
      /primary key, a unique constraint, or a unique index/i,
    );
    const plainIndex = applyOk(m, addIndex(tableNamed(m, "parent").id, [p(m, "note")]), ctx);
    expect(
      applyRejected(plainIndex, createForeignKey(fk(plainIndex, ["z"], ["note"])), ctx),
    ).toMatch(/unique index/i);
  });

  it("is blocked when paired types differ (SF-V062), naming the columns", () => {
    const { m } = setup({ x: "text" });
    expect(applyRejected(m, createForeignKey(fk(m, ["x", "y"], ["a", "b"])), ctx)).toMatch(
      /x \(text\).*a \(bigint\).*incompatible/i,
    );
  });

  it("is blocked for empty lists, duplicate columns, unknown tables, and columns of other tables", () => {
    const { m } = setup();
    expect(applyRejected(m, createForeignKey(fk(m, [], [])), ctx)).toMatch(/at least one column/i);
    expect(applyRejected(m, createForeignKey(fk(m, ["x", "x"], ["a", "b"])), ctx)).toMatch(
      /more than once/i,
    );
    expect(
      applyRejected(
        m,
        createForeignKey({ ...fk(m, ["x"], ["a"]), parentTableId: "tbl_missing" }),
        ctx,
      ),
    ).toMatch(/not found/i);
    expect(
      applyRejected(
        m,
        createForeignKey({
          ...fk(m, ["x", "y"], ["a", "b"]),
          childColumnIds: [p(m, "a"), c(m, "y")],
        }),
        ctx,
      ),
    ).toMatch(/not in table child/i);
  });

  it("exposes the same pre-check for the relationship form (null when allowed)", () => {
    const { m } = setup({ x: "text" });
    expect(checkForeignKey(m, fk(m, ["z"], ["code"]))).toBeNull();
    expect(checkForeignKey(m, fk(m, ["x", "y"], ["a", "b"]))).toMatch(/incompatible/);
  });
});

describe("parentKeyCandidates (relationship form)", () => {
  it("lists the primary key, unique constraints, and unique indexes of the parent table", () => {
    const { m, parent } = setup();
    const withIndexes = applyOk(
      applyOk(m, addIndex(parent, [p(m, "note")], { unique: true }), ctx),
      addIndex(parent, [p(m, "code"), p(m, "note")], { unique: false }),
      ctx,
    );
    expect(
      parentKeyCandidates(withIndexes, parent).map((k) => [k.kind, k.columnIds.length, k.label]),
    ).toEqual([
      ["primaryKey", 2, "Primary key parent_pkey (a, b)"],
      ["uniqueConstraint", 1, "Unique constraint parent_code_key (code)"],
      ["index", 1, "Unique index parent_note_idx (note)"],
    ]);
    expect(parentKeyCandidates(m, "tbl_missing")).toEqual([]);
  });
});

describe("updateForeignKey / deleteForeignKey (FR-043, FR-044)", () => {
  it("edits actions and the name, then deletes", () => {
    const { m } = setup();
    let after = applyOk(m, createForeignKey(fk(m, ["z"], ["code"])), ctx);
    const id = after.schema.foreignKeys[0]!.id;
    after = applyOk(
      after,
      updateForeignKey(id, { onDelete: "CASCADE", onUpdate: "RESTRICT", name: "child_code_fk" }),
      ctx,
    );
    expect(after.schema.foreignKeys[0]).toMatchObject({
      onDelete: "CASCADE",
      onUpdate: "RESTRICT",
      name: "child_code_fk",
    });
    after = applyOk(after, updateForeignKey(id, { name: "  " }), ctx);
    expect(after.schema.foreignKeys[0]?.name).toBeNull();
    after = applyOk(after, deleteForeignKey(id), ctx);
    expect(after.schema.foreignKeys).toEqual([]);
    expect(applyRejected(after, deleteForeignKey(id), ctx)).toMatch(/not found/i);
  });

  it("allows SET NULL / SET DEFAULT to be chosen (validation flags problems instead, FR-046)", () => {
    const { m } = setup();
    const after = applyOk(
      m,
      createForeignKey(fk(m, ["z"], ["code"], { onDelete: "SET DEFAULT", onUpdate: "SET NULL" })),
      ctx,
    );
    expect(after.schema.foreignKeys[0]).toMatchObject({
      onDelete: "SET DEFAULT",
      onUpdate: "SET NULL",
    });
  });
});

describe("references by ID (FR-045)", () => {
  it("renaming a referenced table or column leaves the foreign key unchanged", () => {
    const { m } = setup();
    let after = applyOk(m, createForeignKey(fk(m, ["z"], ["code"])), ctx);
    const before = after.schema.foreignKeys[0];
    after = applyOk(after, renameTable(tableNamed(after, "parent").id, "parents"), ctx);
    after = applyOk(
      after,
      renameColumn(columnId(tableNamed(after, "parents"), "code"), "ref_code"),
      ctx,
    );
    after = applyOk(
      after,
      renameColumn(columnId(tableNamed(after, "child"), "z"), "parent_code"),
      ctx,
    );
    expect(after.schema.foreignKeys[0]).toEqual(before);
  });
});
