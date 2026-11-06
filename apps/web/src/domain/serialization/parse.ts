/**
 * Opening untrusted files (T074, FR-083, FR-084, research R8, Constitution IV.8).
 *
 * Pipeline: size cap (10 MB) → strict UTF-8 decode → JSON.parse with a reviver that drops
 * `__proto__` / `constructor` / `prototype` → well-formed Unicode check (rule 11) → format-version
 * check → generated structural validator (precompiled Ajv) → layout reconciliation. Any failure
 * returns a clear message and the
 * caller keeps its current model. Semantic problems do not block opening (FR-073).
 */
import { validateCanonicalModel } from "contracts";
import { findFreePosition, snap } from "../layout/placement";
import { deepFreeze, type Model } from "../model";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const SUPPORTED_FORMAT_VERSION = 1;

export type ParseResult = { ok: true; model: Model } | { ok: false; message: string };

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const fail = (message: string): ParseResult => ({ ok: false, message });

/** Message for files that are too large; also used before reading a file at all. */
export function checkFileSize(size: number): string | null {
  return size > MAX_FILE_BYTES ? "The file is larger than 10 MB." : null;
}

function describeValidationError(): string {
  const error = validateCanonicalModel.errors?.[0];
  if (!error) return "unknown structural problem";
  return `${error.instancePath || "the file"} ${error.message ?? "is invalid"}`;
}

/**
 * Rule 11 (contracts/canonical-schema-v1.md): every string and object key must be well-formed
 * Unicode. A JSON escape for an unpaired surrogate decodes to a lone surrogate, which JSON Schema
 * cannot reject, so readers check after parsing. Iterative, so deep nesting cannot overflow.
 */
function isWellFormedDeep(root: unknown): boolean {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value === "string") {
      if (!value.isWellFormed()) return false;
    } else if (Array.isArray(value)) {
      for (const item of value) stack.push(item);
    } else if (value !== null && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (!key.isWellFormed()) return false;
        stack.push(child);
      }
    }
  }
  return true;
}

/** Positions on the grid; tables without a position are placed without overlap (FR-012). */
function reconcileLayout(model: Model): Model {
  const tableIds = new Set(model.schema.tables.map((t) => t.id));
  const positions: Model["layout"]["tables"] = {};
  for (const [tableId, position] of Object.entries(model.layout.tables)) {
    if (position && tableIds.has(tableId))
      positions[tableId] = { x: snap(position.x), y: snap(position.y) };
  }
  let reconciled: Model = { ...model, layout: { ...model.layout, tables: positions } };
  for (const table of model.schema.tables) {
    if (!positions[table.id]) {
      const position = findFreePosition(reconciled, table);
      reconciled = {
        ...reconciled,
        layout: {
          ...reconciled.layout,
          tables: { ...reconciled.layout.tables, [table.id]: position },
        },
      };
    }
  }
  return reconciled;
}

/** Parses file bytes into a model, or explains why the file cannot be opened. */
export function safeParse(bytes: Uint8Array): ParseResult {
  const tooLarge = checkFileSize(bytes.byteLength);
  if (tooLarge) return fail(tooLarge);

  let text: string;
  try {
    // A leading UTF-8 BOM is accepted and removed (TextDecoder default).
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return fail("The file is not valid UTF-8 text.");
  }

  let data: unknown;
  try {
    data = JSON.parse(text, (key, value: unknown) => (DANGEROUS_KEYS.has(key) ? undefined : value));
  } catch {
    return fail("The file is not valid JSON.");
  }

  if (!isWellFormedDeep(data)) return fail("The file contains invalid Unicode text.");

  if (
    data === null ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    !("formatVersion" in data)
  ) {
    return fail("This file is not a SchemaForge model.");
  }
  const { formatVersion } = data as { formatVersion: unknown };
  if (formatVersion !== SUPPORTED_FORMAT_VERSION) {
    return fail(
      `Unsupported format version ${JSON.stringify(formatVersion)}. This editor opens version ${SUPPORTED_FORMAT_VERSION} files.`,
    );
  }
  if (!validateCanonicalModel(data)) {
    return fail(`This file is not a valid SchemaForge model: ${describeValidationError()}.`);
  }
  return { ok: true, model: deepFreeze(reconcileLayout(data)) };
}
