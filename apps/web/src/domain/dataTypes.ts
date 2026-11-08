/**
 * PostgreSQL data-type catalog for MVP 1 (FR-021, FR-022, FR-023, FR-042).
 * Must list exactly the `DataType` enum of canonical-schema.v1, in the same order.
 */
import type { DataType } from "contracts";

export type { DataType };

export const DATA_TYPES = [
  "smallint",
  "integer",
  "bigint",
  "numeric",
  "decimal",
  "real",
  "double precision",
  "boolean",
  "char",
  "varchar",
  "text",
  "date",
  "time",
  "timestamp",
  "timestamptz",
  "interval",
  "uuid",
  "json",
  "jsonb",
  "bytea",
] as const satisfies readonly DataType[];

const LENGTH_TYPES: ReadonlySet<DataType> = new Set(["char", "varchar"]);
const PRECISION_SCALE_TYPES: ReadonlySet<DataType> = new Set(["numeric", "decimal"]);
const INTEGER_TYPES: ReadonlySet<DataType> = new Set(["smallint", "integer", "bigint"]);
const DATE_TIME_TYPES: ReadonlySet<DataType> = new Set([
  "date",
  "time",
  "timestamp",
  "timestamptz",
]);

/** True if the type takes a length, e.g. `varchar(255)` (FR-022). */
export function acceptsLength(type: DataType): boolean {
  return LENGTH_TYPES.has(type);
}

/** True if the type takes precision and scale, e.g. `numeric(10,2)` (FR-022). */
export function acceptsPrecisionScale(type: DataType): boolean {
  return PRECISION_SCALE_TYPES.has(type);
}

/** True for the integer types that may be identity columns (FR-023). */
export function isIntegerType(type: DataType): boolean {
  return INTEGER_TYPES.has(type);
}

/** True for types that accept `now()` / `current_timestamp` defaults (FR-024). */
export function isDateTimeType(type: DataType): boolean {
  return DATE_TIME_TYPES.has(type);
}

/**
 * Base type used for foreign-key compatibility (FR-042): `numeric` and `decimal` are the same
 * type in PostgreSQL; every other type is its own base type.
 */
export function baseTypeOf(type: DataType): DataType {
  return type === "decimal" ? "numeric" : type;
}

/** Display form of a column type, e.g. `varchar(255)`, `numeric(10,2)`, `numeric(10)`, `text`. */
export function formatDataType(column: {
  dataType: DataType;
  length: number | null;
  precision: number | null;
  scale: number | null;
}): string {
  if (acceptsLength(column.dataType) && column.length !== null) {
    return `${column.dataType}(${column.length})`;
  }
  if (acceptsPrecisionScale(column.dataType) && column.precision !== null) {
    return column.scale !== null
      ? `${column.dataType}(${column.precision},${column.scale})`
      : `${column.dataType}(${column.precision})`;
  }
  return column.dataType;
}
