/**
 * In-memory model helpers (T023). The model types are **generated** from canonical-schema.v1
 * (Constitution III.4); this module only adds constructors and read-only lookups.
 *
 * Models are immutable: every change produces a new model via a command (domain/commands/core.ts),
 * and models are deep-frozen.
 */
import type {
  Column,
  ForeignKey,
  Index,
  Layout,
  Model,
  PrimaryKey,
  Schema,
  Table,
  TablePosition,
  UniqueConstraint,
  Viewport,
} from "contracts";

export type {
  Column,
  ForeignKey,
  Index,
  Layout,
  Model,
  PrimaryKey,
  Schema,
  Table,
  TablePosition,
  UniqueConstraint,
  Viewport,
};

/** Default view: origin, 100 % zoom (`zoomPercent` is an integer 10–400). */
export const DEFAULT_VIEWPORT: Viewport = Object.freeze({ x: 0, y: 0, zoomPercent: 100 });

/** Recursively freezes plain objects and arrays. Already-frozen subtrees are skipped. */
export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  return value;
}

/** A new, empty PostgreSQL model (FR-002). */
export function emptyModel(): Model {
  return deepFreeze({
    formatVersion: 1,
    dialect: "postgresql",
    schema: { tables: [], foreignKeys: [] },
    layout: { tables: {}, viewport: { ...DEFAULT_VIEWPORT } },
  });
}

export function findTable(model: Model, tableId: string): Table | undefined {
  return model.schema.tables.find((table) => table.id === tableId);
}

export interface ColumnLocation {
  table: Table;
  column: Column;
  /** Position of the column within its table (user order). */
  index: number;
}

export function findColumn(model: Model, columnId: string): ColumnLocation | undefined {
  for (const table of model.schema.tables) {
    const index = table.columns.findIndex((column) => column.id === columnId);
    const column = table.columns[index];
    if (column) return { table, column, index };
  }
  return undefined;
}

export function findForeignKey(model: Model, foreignKeyId: string): ForeignKey | undefined {
  return model.schema.foreignKeys.find((fk) => fk.id === foreignKeyId);
}

/** Layout position of a table, if it has one. */
export function positionOf(model: Model, tableId: string): TablePosition | undefined {
  return model.layout.tables[tableId];
}
