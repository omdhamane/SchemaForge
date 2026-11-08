/**
 * Default-value classifier (T045, FR-024, contracts/validation-rules.md "Default grammar").
 *
 * Defaults are stored exactly as entered and only **classified** against a small grammar — they
 * are never evaluated (Constitution IV.3). Every pattern is anchored and linear, so long input
 * cannot cause catastrophic backtracking.
 */
import { isDateTimeType, type DataType } from "./dataTypes";
import { trimAscii } from "./text";

export type DefaultClassification =
  | { kind: "ok" }
  | { kind: "notAllowed" } // SF-V040
  | { kind: "typeMismatch" }; // SF-V041

type Form = "integer" | "decimal" | "string" | "boolean" | "null" | "now" | "uuid";

const INTEGER = /^-?[0-9]+$/;
const DECIMAL = /^-?[0-9]+\.[0-9]+$|^-?[0-9]+(?:\.[0-9]+)?[eE][+-]?[0-9]+$/;
/** Single-quoted string; a quote inside is written as two quotes ('it''s'). */
const STRING = /^'(?:[^']|'')*'$/;

const NUMERIC_TYPES: ReadonlySet<DataType> = new Set([
  "smallint",
  "integer",
  "bigint",
  "numeric",
  "decimal",
  "real",
  "double precision",
]);
const DECIMAL_TYPES: ReadonlySet<DataType> = new Set([
  "numeric",
  "decimal",
  "real",
  "double precision",
]);
const STRING_TYPES: ReadonlySet<DataType> = new Set([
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
]);

/** U+0000: PostgreSQL rejects it anywhere in SQL text (feature 003, research R14). */
const NUL = String.fromCharCode(0);

function formOf(text: string): Form | null {
  if (text.includes(NUL)) return null;
  const value = trimAscii(text);
  const lower = value.toLowerCase();
  if (INTEGER.test(value)) return "integer";
  if (DECIMAL.test(value)) return "decimal";
  if (STRING.test(value)) return "string";
  if (lower === "true" || lower === "false") return "boolean";
  if (lower === "null") return "null";
  if (lower === "now()" || lower === "current_timestamp") return "now";
  if (lower === "gen_random_uuid()") return "uuid";
  return null;
}

function compatible(form: Form, column: { dataType: DataType; nullable: boolean }): boolean {
  switch (form) {
    case "integer":
      return NUMERIC_TYPES.has(column.dataType);
    case "decimal":
      return DECIMAL_TYPES.has(column.dataType);
    case "string":
      return STRING_TYPES.has(column.dataType);
    case "boolean":
      return column.dataType === "boolean";
    case "null":
      return column.nullable;
    case "now":
      return isDateTimeType(column.dataType);
    case "uuid":
      return column.dataType === "uuid";
  }
}

/** Classifies a default value for a column. Pure: never evaluates `text`. */
export function classifyDefault(
  text: string,
  column: { dataType: DataType; nullable: boolean },
): DefaultClassification {
  const form = formOf(text);
  if (!form) return { kind: "notAllowed" };
  return compatible(form, column) ? { kind: "ok" } : { kind: "typeMismatch" };
}
