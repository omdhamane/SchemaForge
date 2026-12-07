/**
 * Cell values (feature 010; specs/010-table-data/contracts/data-checks.md §1, §2). Mirrors
 * services/schema-engine/src/schema_engine/validation/values.py; parity is proven by the shared
 * semantic fixtures. Values are text in PostgreSQL's input form; the grammar is stricter than
 * PostgreSQL's, so a value that passes is accepted by PostgreSQL. `valueKey` gives the equality
 * key PostgreSQL would use for the type (keys are only compared within the editor).
 */
import type { Column } from "../model";

export const INVALID = "SF-V101";
export const TOO_LONG = "SF-V102";
export const OUT_OF_PRECISION = "SF-V103";
export type ValueCode = typeof INVALID | typeof TOO_LONG | typeof OUT_OF_PRECISION;

const INTEGER = /^[+-]?[0-9]+$/;
const DECIMAL = /^([+-]?)([0-9]+)?(?:\.([0-9]*))?$/;
const FLOAT = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
const DATE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const TIME = /^([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{1,6}))?)?$/;
const OFFSET = /^(?:Z|([+-])([0-9]{2})(?::?([0-9]{2}))?)$/;
const INTERVAL =
  /^P(?:([0-9]{1,9})Y)?(?:([0-9]{1,9})M)?(?:([0-9]{1,9})W)?(?:([0-9]{1,9})D)?(?:T(?:([0-9]{1,9})H)?(?:([0-9]{1,9})M)?(?:([0-9]{1,9})(?:\.([0-9]{1,6})[0-9]*)?S)?)?$/;
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const BYTEA = /^\\x(?:[0-9a-fA-F]{2})*$/;
const JSONB_NUL = /\\u0000/i;

const INT_RANGE: Partial<Record<Column["dataType"], [bigint, bigint]>> = {
  smallint: [-(2n ** 15n), 2n ** 15n - 1n],
  integer: [-(2n ** 31n), 2n ** 31n - 1n],
  bigint: [-(2n ** 63n), 2n ** 63n - 1n],
};
const REAL_MAX = 3.4028234663852886e38;
const REAL_MIN_NORMAL = 1.1754943508222875e-38;
const DOUBLE_MIN_NORMAL = 2.2250738585072014e-308;
const SPECIAL_FLOATS: Record<string, number> = {
  nan: Number.NaN,
  infinity: Number.POSITIVE_INFINITY,
  "-infinity": Number.NEGATIVE_INFINITY,
};
const DAY_MICROS = 86_400_000_000n;

function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function parseDate(text: string): [number, number, number] | null {
  const m = DATE.exec(text);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year < 1 || year > 9999 || month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return [year, month, day];
}

/** Microseconds since midnight (24:00 is a whole day), or null. */
function parseTime(text: string): bigint | null {
  const m = TIME.exec(text);
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  const seconds = m[3] === undefined ? 0 : Number(m[3]);
  const micros = m[4] === undefined ? 0 : Number(m[4].padEnd(6, "0"));
  if (hours === 24) return minutes === 0 && seconds === 0 && micros === 0 ? DAY_MICROS : null;
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  return BigInt(((hours * 60 + minutes) * 60 + seconds) * 1_000_000 + micros);
}

/** Days since 1970-01-01 (proleptic Gregorian), the same algorithm as the engine. */
function daysFromCivil(year: number, month: number, day: number): bigint {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return BigInt(era * 146_097 + doe - 719_468);
}

function parseTimestamp(text: string): bigint | null {
  if (text.length < 11 || (text[10] !== "T" && text[10] !== " ")) return null;
  const date = parseDate(text.slice(0, 10));
  const time = parseTime(text.slice(11));
  if (!date || time === null) return null;
  return daysFromCivil(...date) * DAY_MICROS + time;
}

/** `timestamp` + offset → [timestamp text, offset seconds], or null. */
function splitOffset(text: string): [string, number] | null {
  for (let start = text.length - 1; start > 9; start--) {
    const ch = text[start]!;
    if (ch !== "Z" && ch !== "+" && ch !== "-") continue;
    const m = OFFSET.exec(text.slice(start));
    if (!m) return null;
    if (ch === "Z") return [text.slice(0, start), 0];
    const hours = Number(m[2]);
    const minutes = Number(m[3] ?? "0");
    if (hours > 15 || minutes > 59) return null;
    return [text.slice(0, start), (m[1] === "-" ? -1 : 1) * (hours * 3600 + minutes * 60)];
  }
  return null;
}

function intervalMicros(text: string): bigint | null {
  const m = INTERVAL.exec(text);
  if (!m) return null;
  const parts = m.slice(1, 8);
  if (!parts.some((g) => g !== undefined)) return null;
  if (text.includes("T") && !parts.slice(4).some((g) => g !== undefined)) return null;
  const [years, months, weeks, days, hours, minutes, seconds] = parts.map((g) => BigInt(g ?? "0"));
  const micros = BigInt(m[8] === undefined ? 0 : Number(m[8].padEnd(6, "0")));
  const totalDays = (years! * 12n + months!) * 30n + weeks! * 7n + days!;
  return (((totalDays * 24n + hours!) * 60n + minutes!) * 60n + seconds!) * 1_000_000n + micros;
}

function decimalParts(text: string): [string, string, string] | null {
  const m = DECIMAL.exec(text);
  if (!m || (m[2] === undefined && !m[3])) return null;
  return [m[1] ?? "", m[2] ?? "", m[3] ?? ""];
}

function parseFloatValue(text: string, dataType: Column["dataType"]): number | null {
  const special = SPECIAL_FLOATS[text.toLowerCase()];
  if (special !== undefined) return special;
  if (!FLOAT.test(text)) return null;
  const value = Number(text);
  const size = Math.abs(value);
  if (dataType === "real") {
    if (size > REAL_MAX || (size !== 0 && size < REAL_MIN_NORMAL)) return null;
    return Math.fround(value);
  }
  if (size === Number.POSITIVE_INFINITY || (size !== 0 && size < DOUBLE_MIN_NORMAL)) return null;
  return value;
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** The check code a set, non-NULL value fails (SF-V101 – SF-V103), or null. */
export function checkValue(column: Column, value: string): ValueCode | null {
  if (value.includes("\u0000")) return INVALID;
  const t = column.dataType;
  const range = INT_RANGE[t];
  if (range) {
    if (!INTEGER.test(value)) return INVALID;
    const n = BigInt(value);
    return n >= range[0] && n <= range[1] ? null : INVALID;
  }
  switch (t) {
    case "numeric":
    case "decimal": {
      if (value.toLowerCase() === "nan") return null;
      const parts = decimalParts(value);
      if (!parts) return INVALID;
      if (column.precision === null) return null;
      const scale = column.scale ?? 0;
      const integer = parts[1].replace(/^0+/, "");
      const fraction = parts[2].replace(/0+$/, "");
      return integer.length > column.precision - scale || fraction.length > scale
        ? OUT_OF_PRECISION
        : null;
    }
    case "real":
    case "double precision":
      return parseFloatValue(value, t) === null ? INVALID : null;
    case "boolean":
      return value.toLowerCase() === "true" || value.toLowerCase() === "false" ? null : INVALID;
    case "char":
    case "varchar": {
      const limit = column.length ?? (t === "char" ? 1 : null);
      return limit !== null && [...value].length > limit ? TOO_LONG : null;
    }
    case "text":
      return null;
    case "date":
      return parseDate(value) ? null : INVALID;
    case "time":
      return parseTime(value) === null ? INVALID : null;
    case "timestamp":
      return parseTimestamp(value) === null ? INVALID : null;
    case "timestamptz": {
      const split = splitOffset(value);
      return split && parseTimestamp(split[0]) !== null ? null : INVALID;
    }
    case "interval":
      return intervalMicros(value) === null ? INVALID : null;
    case "uuid":
      return UUID.test(value) ? null : INVALID;
    case "json":
      return isJson(value) ? null : INVALID;
    case "jsonb":
      return isJson(value) && !JSONB_NUL.test(value) ? null : INVALID;
    case "bytea":
      return BYTEA.test(value) ? null : INVALID;
    default:
      return INVALID;
  }
}

/** The equality key of a valid value (data-checks.md §2). */
export function valueKey(column: Column, value: string): string {
  const t = column.dataType;
  if (INT_RANGE[t]) return BigInt(value).toString();
  switch (t) {
    case "numeric":
    case "decimal": {
      if (value.toLowerCase() === "nan") return "NaN";
      const [sign, rawInteger, rawFraction] = decimalParts(value)!;
      const integer = rawInteger.replace(/^0+/, "");
      const fraction = rawFraction.replace(/0+$/, "");
      if (!integer && !fraction) return "0";
      return (sign === "-" ? "-" : "") + (integer || "0") + (fraction ? `.${fraction}` : "");
    }
    case "real":
    case "double precision": {
      const n = parseFloatValue(value, t)!;
      return Number.isNaN(n) ? "NaN" : String(n === 0 ? 0 : n);
    }
    case "boolean":
    case "uuid":
    case "bytea":
      return value.toLowerCase();
    case "char":
      return value.replace(/ +$/, "");
    case "time":
      return String(parseTime(value));
    case "timestamp":
      return String(parseTimestamp(value));
    case "timestamptz": {
      const [stamp, offset] = splitOffset(value)!;
      return String(parseTimestamp(stamp)! - BigInt(offset) * 1_000_000n);
    }
    case "interval":
      return String(intervalMicros(value));
    default:
      return value;
  }
}
