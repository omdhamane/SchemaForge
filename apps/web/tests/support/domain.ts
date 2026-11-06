/** Helpers for domain tests: deterministic IDs and apply-and-assert wrappers. */
import { expect } from "vitest";
import { apply, type Command, type CommandContext } from "@/domain/commands/core";
import { createIdFactory } from "@/domain/ids";
import { deepFreeze, type ForeignKey, type Model, type Table } from "@/domain/model";

/** Deterministic PRNG (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function testContext(seed = 7): CommandContext {
  return { ids: createIdFactory({ now: () => 1_700_000_000_000, random: seeded(seed) }) };
}

/** Applies a command that must succeed; returns the new model. */
export function applyOk(model: Model, command: Command, ctx: CommandContext): Model {
  const result = apply({ model, revision: 0 }, command, ctx);
  if (!result.ok) throw new Error(`Expected ${command.type} to succeed: ${result.reason}`);
  return result.model;
}

/** Applies a command that must be rejected; returns the reason. */
export function applyRejected(model: Model, command: Command, ctx: CommandContext): string {
  const result = apply({ model, revision: 0 }, command, ctx);
  if (result.ok) throw new Error(`Expected ${command.type} to be rejected`);
  expect(result.model).toBe(model);
  return result.reason;
}

export const lastTable = (model: Model): Table => {
  const table = model.schema.tables.at(-1);
  if (!table) throw new Error("model has no tables");
  return table;
};

export const tableNamed = (model: Model, name: string): Table => {
  const table = model.schema.tables.find((t) => t.name === name);
  if (!table) throw new Error(`no table named ${name}`);
  return table;
};

export const columnId = (table: Table, name: string): string => {
  const column = table.columns.find((c) => c.name === name);
  if (!column) throw new Error(`no column ${name} in ${table.name}`);
  return column.id;
};

/** Adds a foreign key directly (FK commands arrive with US2). */
export function withForeignKey(model: Model, fk: ForeignKey): Model {
  return deepFreeze({
    ...model,
    schema: { ...model.schema, foreignKeys: [...model.schema.foreignKeys, fk] },
  });
}
