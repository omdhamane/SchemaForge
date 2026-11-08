/** T024 — command core: immutable models, revisions, view-only commands (FR-085, FR-087). */
import { describe, expect, it } from "vitest";
import { apply, defineCommand, type Document } from "@/domain/commands/core";
import { createIdFactory } from "@/domain/ids";
import { emptyModel, findColumn, findTable, type Model, type Table } from "@/domain/model";

const ctx = { ids: createIdFactory({ now: () => 1_700_000_000_000, random: () => 0.5 }) };

const addTable = (name: string) =>
  defineCommand("test.addTable", (model, { ids }) => {
    const table: Table = {
      id: ids.newId("tbl"),
      name,
      columns: [],
      primaryKey: null,
      uniqueConstraints: [],
      indexes: [],
    };
    return {
      ok: true,
      model: { ...model, schema: { ...model.schema, tables: [...model.schema.tables, table] } },
    };
  });

const pan = (x: number) =>
  defineCommand(
    "test.pan",
    (model) => ({
      ok: true,
      model: { ...model, layout: { ...model.layout, viewport: { ...model.layout.viewport, x } } },
    }),
    { viewOnly: true },
  );

const reject = defineCommand("test.reject", () => ({ ok: false, reason: "name already in use" }));
const noop = defineCommand("test.noop", (model) => ({ ok: true, model }));

const start = (): Document => ({ model: emptyModel(), revision: 0 });

describe("emptyModel (T023)", () => {
  it("is a PostgreSQL v1 model with no tables and a 100 % viewport at the origin", () => {
    expect(emptyModel()).toEqual({
      formatVersion: 1,
      dialect: "postgresql",
      schema: { tables: [], foreignKeys: [] },
      layout: { tables: {}, viewport: { x: 0, y: 0, zoomPercent: 100 } },
    } satisfies Model);
  });

  it("is frozen", () => {
    expect(Object.isFrozen(emptyModel().schema.tables)).toBe(true);
  });
});

describe("apply", () => {
  it("returns a new model and an incremented revision for a schema change", () => {
    const doc = start();
    const result = apply(doc, addTable("customer"), ctx);
    expect(result.ok).toBe(true);
    expect(result.model).not.toBe(doc.model);
    expect(result.revision).toBe(1);
    expect(result.viewOnly).toBe(false);
    expect(result.model.schema.tables.map((t) => t.name)).toEqual(["customer"]);
    expect(doc.model.schema.tables).toEqual([]);
  });

  it("deep-freezes the resulting model so later mutation is impossible", () => {
    const { model } = apply(start(), addTable("customer"), ctx);
    const table = model.schema.tables[0];
    expect(Object.isFrozen(model)).toBe(true);
    expect(Object.isFrozen(table)).toBe(true);
    expect(() => {
      (table as { name: string }).name = "x";
    }).toThrow(TypeError);
  });

  it("marks view-only commands and does not increment the revision (FR-087)", () => {
    const doc = start();
    const result = apply(doc, pan(40), ctx);
    expect(result.ok).toBe(true);
    expect(result.viewOnly).toBe(true);
    expect(result.revision).toBe(0);
    expect(result.model.layout.viewport.x).toBe(40);
  });

  it("returns { ok: false, reason } and leaves model and revision unchanged on rejection", () => {
    const doc = apply(start(), addTable("customer"), ctx);
    const result = apply(doc, reject, ctx);
    expect(result).toMatchObject({ ok: false, reason: "name already in use" });
    expect(result.model).toBe(doc.model);
    expect(result.revision).toBe(doc.revision);
  });

  it("does not increment the revision when a command returns the same model", () => {
    const doc = apply(start(), addTable("customer"), ctx);
    const result = apply(doc, noop, ctx);
    expect(result.ok).toBe(true);
    expect(result.model).toBe(doc.model);
    expect(result.revision).toBe(doc.revision);
  });

  it("surfaces commands that try to mutate their input instead of copying it", () => {
    const doc = apply(start(), addTable("customer"), ctx);
    const mutating = defineCommand("test.mutate", (model) => {
      (model.schema.tables as Table[]).push(model.schema.tables[0] as Table);
      return { ok: true, model };
    });
    expect(() => apply(doc, mutating, ctx)).toThrow(TypeError);
  });
});

describe("lookup helpers (T023)", () => {
  it("finds tables and columns by ID", () => {
    const doc = apply(start(), addTable("customer"), ctx);
    const table = doc.model.schema.tables[0] as Table;
    const withColumn = apply(
      doc,
      defineCommand("test.addColumn", (model, { ids }) => ({
        ok: true,
        model: {
          ...model,
          schema: {
            ...model.schema,
            tables: model.schema.tables.map((t) =>
              t.id === table.id
                ? {
                    ...t,
                    columns: [
                      {
                        id: ids.newId("col"),
                        name: "id",
                        dataType: "bigint",
                        length: null,
                        precision: null,
                        scale: null,
                        nullable: false,
                        default: null,
                        identity: true,
                      },
                    ],
                  }
                : t,
            ),
          },
        },
      })),
      ctx,
    );
    const columnId = withColumn.model.schema.tables[0]?.columns[0]?.id ?? "";
    expect(findTable(withColumn.model, table.id)?.name).toBe("customer");
    expect(findTable(withColumn.model, "tbl_missing")).toBeUndefined();
    expect(findColumn(withColumn.model, columnId)).toMatchObject({
      table: { id: table.id },
      column: { name: "id" },
      index: 0,
    });
    expect(findColumn(withColumn.model, "col_missing")).toBeUndefined();
  });
});
