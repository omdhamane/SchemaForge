/**
 * Sample rows (feature 011; FR-010 – FR-016; spec US2). Pure and seeded: the same model, counts and
 * seed give the same values (row IDs come from the caller).
 *
 * - Tables are generated in foreign-key order (parents first); a foreign key takes all its values
 *   from one parent row (existing or generated). A self-reference points at an earlier row, or at
 *   the row itself when it targets the row's own key. With no parent row, a nullable foreign key is
 *   NULL and a NOT NULL one makes the request impossible.
 * - Columns in a primary key, unique constraint or unique index get values from a per-table
 *   sequence (`k`), checked against existing rows with the data checks' equality.
 * - Identity columns, and columns with a default outside keys and foreign keys, are not set; an
 *   identity column a foreign key references gets explicit values (FR-013).
 * Every value passes the type grammar of data-checks.md §1.
 */
import type { Row } from "contracts";
import type { Column, Model, Table } from "../model";
import { checkValue, valueKey } from "./values";

export interface GenerateRequest {
  /** Rows to generate per table ID (0 – 1,000). */
  counts: Readonly<Record<string, number>>;
  seed: number;
  /** Remove the tables' existing rows first. */
  replace: boolean;
}

export type GenerateResult =
  { ok: true; rows: Record<string, Row[]> } | { ok: false; reason: string };

const MAX_ROWS = 1000;

/** mulberry32: a small, fast, seeded PRNG. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a of a string, to give each table its own stream for one seed. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const pad = (n: number, width: number) => String(n).padStart(width, "0");
const DAY = 86_400_000;
const EPOCH_2026 = Date.UTC(2026, 0, 1);

function isoDate(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}`;
}

function isoTime(seconds: number): string {
  return `${pad(Math.floor(seconds / 3600), 2)}:${pad(Math.floor(seconds / 60) % 60, 2)}:${pad(seconds % 60, 2)}`;
}

const INT_MAX: Partial<Record<Column["dataType"], number>> = {
  smallint: 32767,
  integer: 2147483647,
  bigint: Number.MAX_SAFE_INTEGER,
};

/** A short text in at most `limit` characters ending in a unique part, or null if it can't fit. */
function uniqueText(prefix: string, k: number, limit: number | null): string | null {
  const tail = k.toString(36);
  if (limit === null) return `${prefix}_${tail}`;
  if (tail.length > limit) return null;
  const head = `${prefix}_`.slice(0, Math.max(0, limit - tail.length));
  return head + tail;
}

/**
 * A value for `column`: from the sequence number `k` when `unique`, otherwise from `rng`. Null when
 * no valid unique value exists (the column is too small for `k`).
 */
export function sampleValue(
  column: Column,
  k: number,
  unique: boolean,
  rng: () => number,
): string | null {
  const r = (n: number) => Math.floor(rng() * n);
  const name = column.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 12) || "v";
  switch (column.dataType) {
    case "smallint":
    case "integer":
    case "bigint": {
      const value = unique ? k : 1 + r(1000);
      return value <= INT_MAX[column.dataType]! ? String(value) : null;
    }
    case "numeric":
    case "decimal": {
      const scale = column.precision === null ? 2 : (column.scale ?? 0);
      const maxInt =
        column.precision === null ? 99999 : 10 ** Math.min(column.precision - scale, 15) - 1;
      const integer = unique ? k : r(Math.min(maxInt, 9999) + 1);
      if (integer > maxInt) return null;
      const fraction =
        scale > 0 ? `.${pad(unique ? 0 : r(10 ** Math.min(scale, 4)), Math.min(scale, 4))}` : "";
      return `${integer}${fraction}`;
    }
    case "real":
    case "double precision":
      return unique ? `${k}.5` : String(Math.round(rng() * 100_000) / 100);
    case "boolean":
      if (unique) return k === 1 ? "true" : k === 2 ? "false" : null;
      return rng() < 0.5 ? "true" : "false";
    case "char":
    case "varchar": {
      const limit = column.length ?? (column.dataType === "char" ? 1 : null);
      if (unique) return uniqueText(name, k, limit);
      const text = `${name} ${r(1000)}`;
      return limit === null ? text : text.slice(0, limit);
    }
    case "text":
      return unique ? `${name}_${k.toString(36)}` : `${name} ${r(1000)}`;
    case "date": {
      const ms = EPOCH_2026 + (unique ? k : r(365)) * DAY;
      return ms < Date.UTC(9999, 11, 31) ? isoDate(ms) : null;
    }
    case "time": {
      const seconds = unique ? k : r(86_400);
      return seconds < 86_400 ? isoTime(seconds) : null;
    }
    case "timestamp":
    case "timestamptz": {
      const minutes = unique ? k : r(525_600);
      const ms = EPOCH_2026 + minutes * 60_000;
      const text = `${isoDate(ms)} ${isoTime(Math.floor((ms % DAY) / 1000))}`;
      return column.dataType === "timestamptz" ? `${text}+00:00` : text;
    }
    case "interval":
      return `PT${unique ? k : 1 + r(600)}M`;
    case "uuid": {
      // Version-4-shaped; the sequence number in the last group keeps it unique per table.
      const hex = (n: number) => Array.from({ length: n }, () => r(16).toString(16)).join("");
      return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${(unique ? k : r(2 ** 31)).toString(16).padStart(12, "0").slice(-12)}`;
    }
    case "json":
    case "jsonb":
      return `{"n": ${unique ? k : r(1000)}}`;
    case "bytea": {
      const n = unique ? k : r(65_536);
      const hex = n.toString(16);
      return `\\x${hex.length % 2 ? `0${hex}` : hex}`;
    }
    default:
      return null;
  }
}

/** Tables with parents first (Kahn; cycles fall back to model order). */
function tableOrder(model: Model): Table[] {
  const tables = model.schema.tables;
  const parents = new Map(tables.map((t) => [t.id, new Set<string>()]));
  for (const fk of model.schema.foreignKeys) {
    if (
      fk.childTableId !== fk.parentTableId &&
      parents.has(fk.childTableId) &&
      parents.has(fk.parentTableId)
    ) {
      parents.get(fk.childTableId)!.add(fk.parentTableId);
    }
  }
  const done = new Set<string>();
  const out: Table[] = [];
  while (out.length < tables.length) {
    const ready = tables.find(
      (t) => !done.has(t.id) && [...parents.get(t.id)!].every((p) => done.has(p)),
    );
    const next = ready ?? tables.find((t) => !done.has(t.id))!;
    done.add(next.id);
    out.push(next);
  }
  return out;
}

const keySets = (table: Table): string[][] => [
  ...(table.primaryKey ? [[...table.primaryKey.columnIds]] : []),
  ...table.uniqueConstraints.map((u) => [...u.columnIds]),
  ...table.indexes.filter((i) => i.unique).map((i) => [...i.columnIds]),
];

/** The row's key for `columns`, or null when a value is missing or invalid (never compared). */
function tupleKey(
  columns: readonly Column[],
  values: Readonly<Record<string, string | null | undefined>>,
): string | null {
  const parts: string[] = [];
  for (const column of columns) {
    const value = values[column.id];
    if (value === undefined || value === null || checkValue(column, value) !== null) return null;
    parts.push(valueKey(column, value));
  }
  return JSON.stringify(parts);
}

/** Generates the requested rows; `newId` gives each new row its ID. */
export function generateRows(
  model: Model,
  request: GenerateRequest,
  newId: () => string,
): GenerateResult {
  const byId = new Map(model.schema.tables.map((t) => [t.id, t]));
  const final = new Map<string, Row[]>();
  for (const table of model.schema.tables) {
    const keep =
      request.replace && (request.counts[table.id] ?? 0) > 0
        ? []
        : [...(model.data?.tables[table.id]?.rows ?? [])];
    final.set(table.id, keep);
  }
  const referenced = new Set(model.schema.foreignKeys.flatMap((fk) => fk.parentColumnIds));
  const generated: Record<string, Row[]> = {};

  for (const table of tableOrder(model)) {
    const count = request.counts[table.id] ?? 0;
    if (count <= 0) continue;
    if (!Number.isInteger(count) || count > MAX_ROWS)
      return { ok: false, reason: `${table.name}: the row count must be 0 – 1,000.` };
    const rows = final.get(table.id)!;
    if (rows.length + count > MAX_ROWS) {
      return {
        ok: false,
        reason: `${table.name}: ${rows.length} existing rows plus ${count} would exceed 1,000.`,
      };
    }
    const rng = random(hash(`${request.seed}:${table.id}`));
    const columns = new Map(table.columns.map((c) => [c.id, c]));
    const fks = model.schema.foreignKeys.filter(
      (fk) => fk.childTableId === table.id && byId.has(fk.parentTableId),
    );
    const fkColumns = new Set(fks.flatMap((fk) => fk.childColumnIds));
    const keys = keySets(table).map((ids) =>
      ids.map((id) => columns.get(id)).filter((c): c is Column => c !== undefined),
    );
    const keyColumns = new Set(keys.flat().map((c) => c.id));
    const unset = (c: Column) =>
      (c.identity && !referenced.has(c.id)) ||
      (c.default !== null && !keyColumns.has(c.id) && !fkColumns.has(c.id));
    const seen = keys.map(
      (cols) =>
        new Set(
          rows.map((row) => tupleKey(cols, row.values)).filter((k): k is string => k !== null),
        ),
    );
    const added: Row[] = [];
    // Each FK's eligible parent rows, computed once per table (a self FK grows as rows are added).
    const fkInfo = fks.map((fk) => {
      const parentTable = byId.get(fk.parentTableId)!;
      const found = fk.parentColumnIds.map((id) => parentTable.columns.find((c) => c.id === id));
      const parentColumns = found.every((c) => c !== undefined) ? (found as Column[]) : null;
      const self = fk.parentTableId === table.id;
      const candidates = parentColumns
        ? (self ? rows : final.get(fk.parentTableId)!).filter(
            (p) => tupleKey(parentColumns, p.values) !== null,
          )
        : [];
      return { fk, parentTable, parentColumns, self, candidates };
    });
    let k = 0;

    for (let n = 0; n < count; n++) {
      let row: Row | null = null;
      for (let attempt = 0; attempt < 50 && row === null; attempt++) {
        k++;
        const values: Record<string, string | null> = {};
        let impossible: string | null = null;
        for (const column of table.columns) {
          if (fkColumns.has(column.id) || unset(column)) continue;
          const value = sampleValue(column, k, keyColumns.has(column.id), rng);
          if (value === null) {
            impossible = `${table.name}.${column.name} can't hold ${count} distinct values.`;
            break;
          }
          values[column.id] = value;
        }
        if (impossible) return { ok: false, reason: impossible };
        for (const { fk, parentTable, parentColumns, self, candidates } of fkInfo) {
          if (parentColumns === null) continue;
          const childColumns = fk.childColumnIds.map((id) => columns.get(id)!);
          if (candidates.length === 0) {
            const ownKey =
              self &&
              fk.parentColumnIds.every((id) => values[id] !== undefined && values[id] !== null);
            if (ownKey) {
              fk.childColumnIds.forEach((id, i) => (values[id] = values[fk.parentColumnIds[i]!]!));
            } else if (childColumns.every((c) => c.nullable)) {
              fk.childColumnIds.forEach((id) => (values[id] = null));
            } else {
              return {
                ok: false,
                reason: `${table.name} needs rows in ${parentTable.name} first (generate some there too).`,
              };
            }
            continue;
          }
          const parent = candidates[Math.floor(rng() * candidates.length)]!;
          fk.childColumnIds.forEach(
            (id, i) => (values[id] = parent.values[fk.parentColumnIds[i]!] ?? null),
          );
        }
        const tuples = keys.map((cols) => tupleKey(cols, values));
        if (tuples.some((t, i) => t !== null && seen[i]!.has(t))) continue;
        tuples.forEach((t, i) => t !== null && seen[i]!.add(t));
        row = { id: newId(), values };
      }
      if (row === null)
        return {
          ok: false,
          reason: `${table.name}: couldn't find ${count} rows with distinct key values.`,
        };
      added.push(row);
      for (const info of fkInfo) {
        if (info.self && info.parentColumns && tupleKey(info.parentColumns, row.values) !== null)
          info.candidates.push(row);
      }
    }
    final.set(table.id, [...rows, ...added]);
    generated[table.id] = added;
  }
  return { ok: true, rows: generated };
}
