/**
 * Canonical serializer (T073, FR-081, FR-082). Byte rules and element order:
 * specs/001-visual-schema-editor/contracts/serialization.md. The same model always produces the
 * same bytes, and the Python schema engine (feature 003) reproduces them with
 * `json.dumps(obj, sort_keys=True, indent=2, ensure_ascii=False) + "\n"`.
 */
import { GRID } from "../layout/placement";
import type { Row } from "contracts";
import type { Model, Table } from "../model";

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Recursively sorts object keys by UTF-16 code unit (default string sort); arrays keep order. */
function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = sortKeysDeep((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

function normalizeTable(table: Table): Table {
  return {
    ...table,
    // Columns and every column-ID list keep their defined (semantic) order.
    uniqueConstraints: [...table.uniqueConstraints].sort(byId),
    indexes: [...table.indexes].sort(byId),
  };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Serializes a model to the canonical file text. Throws if a table position is not a multiple of
 * 16: positions are snapped when a move ends, so what is shown is exactly what is saved.
 */
export function serialize(model: Model): string {
  const tableIds = new Set(model.schema.tables.map((t) => t.id));
  const positions: Model["layout"]["tables"] = {};
  for (const [tableId, position] of Object.entries(model.layout.tables)) {
    if (!position || !tableIds.has(tableId)) continue; // orphan layout entries are dropped
    if (position.x % GRID !== 0 || position.y % GRID !== 0) {
      throw new Error(`Table position (${position.x}, ${position.y}) is not a multiple of ${GRID}`);
    }
    positions[tableId] = { x: position.x, y: position.y };
  }

  const { viewport } = model.layout;
  const normalized: Model = {
    formatVersion: model.formatVersion,
    dialect: model.dialect,
    schema: {
      tables: [...model.schema.tables].sort(byId).map(normalizeTable),
      foreignKeys: [...model.schema.foreignKeys].sort(byId),
    },
    layout: {
      tables: positions,
      viewport: {
        // `+ 0` turns -0 into 0.
        x: Math.round(viewport.x) + 0,
        y: Math.round(viewport.y) + 0,
        zoomPercent: clamp(Math.round(viewport.zoomPercent), 10, 400),
      },
    },
  };
  // Feature 010: rows only when a table has some (files without rows are unchanged). Rows of a
  // table missing from the schema are kept, so the file still shows them (SF-V108).
  const dataTables: NonNullable<Model["data"]>["tables"] = {};
  for (const [tableId, tableData] of Object.entries(model.data?.tables ?? {})) {
    if (tableData && tableData.rows.length > 0) {
      dataTables[tableId] = {
        rows: tableData.rows.map((row) => ({ id: row.id, values: { ...row.values } })) as [
          Row,
          ...Row[],
        ],
      };
    }
  }
  if (Object.keys(dataTables).length > 0) normalized.data = { tables: dataTables };

  return `${JSON.stringify(sortKeysDeep(normalized), null, 2)}\n`;
}
