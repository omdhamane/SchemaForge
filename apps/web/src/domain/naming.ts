/**
 * Derived default names for unnamed primary keys, unique constraints, indexes, and foreign keys
 * (T046, FR-033, FR-036). Normative algorithm: specs/001-visual-schema-editor/contracts/naming.md;
 * the Python schema engine (feature 003) must produce identical names for the shared fixtures.
 * Derived names are never written to the model file.
 */
import type { Model } from "./model";

export const MAX_IDENTIFIER_BYTES = 63;

const encoder = new TextEncoder();

/** Length in UTF-8 bytes (PostgreSQL's identifier limit is 63 bytes). */
export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length;
}

/** Shortens `prefix` by whole code points until `prefix + suffix` fits in 63 bytes (step 3). */
function fit(prefix: string, suffix: string): string {
  const budget = MAX_IDENTIFIER_BYTES - utf8ByteLength(suffix);
  const points = [...prefix];
  let bytes = utf8ByteLength(prefix);
  while (bytes > budget && points.length > 0) {
    bytes -= utf8ByteLength(points.pop() as string);
  }
  return points.join("") + suffix;
}

interface Unnamed {
  id: string;
  parts: string[];
  label: "pkey" | "key" | "idx" | "fkey";
}

/**
 * Returns a map from element ID to its derived name, for every PK, UQ, IDX, and FK whose `name`
 * is null. Explicitly named elements are not included.
 */
export function deriveNames(model: Model): Map<string, string> {
  const tableName = new Map(model.schema.tables.map((t) => [t.id, t.name]));
  const columnName = new Map(
    model.schema.tables.flatMap((t) => t.columns.map((c) => [c.id, c.name] as const)),
  );
  const columnNames = (ids: readonly string[]) => ids.map((id) => columnName.get(id) ?? id);

  const used = new Set<string>(); // step 4: lowercase explicit names
  const unnamed: Unnamed[] = [];
  const consider = (
    id: string,
    name: string | null,
    parts: () => string[],
    label: Unnamed["label"],
  ) => {
    if (name === null) unnamed.push({ id, parts: parts(), label });
    else used.add(name.toLowerCase());
  };

  for (const table of model.schema.tables) {
    if (table.primaryKey)
      consider(table.primaryKey.id, table.primaryKey.name, () => [table.name], "pkey");
    for (const uq of table.uniqueConstraints) {
      consider(uq.id, uq.name, () => [table.name, ...columnNames(uq.columnIds)], "key");
    }
    for (const idx of table.indexes) {
      consider(idx.id, idx.name, () => [table.name, ...columnNames(idx.columnIds)], "idx");
    }
  }
  for (const fk of model.schema.foreignKeys) {
    consider(
      fk.id,
      fk.name,
      () => [tableName.get(fk.childTableId) ?? fk.childTableId, ...columnNames(fk.childColumnIds)],
      "fkey",
    );
  }

  // Step 5: ascending full-ID order (code units), e.g. fk_… < idx_… < pk_… < uq_….
  unnamed.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const result = new Map<string, string>();
  for (const element of unnamed) {
    const prefix = element.parts.join("_"); // step 2
    let chosen = fit(prefix, `_${element.label}`); // step 3
    for (let n = 1; used.has(chosen.toLowerCase()); n++) {
      chosen = fit(prefix, `_${element.label}${n}`); // step 6
    }
    used.add(chosen.toLowerCase()); // step 7
    result.set(element.id, chosen);
  }
  return result;
}

/** Display name of a constraint, index, or FK: its explicit name or its derived name. */
export function displayName(
  names: Map<string, string>,
  element: { id: string; name: string | null },
): string {
  return element.name ?? names.get(element.id) ?? element.id;
}
