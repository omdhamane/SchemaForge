/**
 * Derived cardinality (T060, FR-051–FR-053, Constitution VIII.4). Cardinality is never stored and
 * never set by the user: it is computed from constraints every time, so it cannot contradict them.
 */
import { findUniqueKey } from "./keys";
import { findTable, type ForeignKey, type Model, type Table } from "./model";

export type Cardinality = "ONE_TO_ONE" | "ONE_TO_MANY";
export type Optionality = "OPTIONAL" | "MANDATORY";

export interface DerivedCardinality {
  cardinality: Cardinality;
  /** Whether a child row may have no parent (any child column nullable). */
  parentOptionality: Optionality;
}

/**
 * ONE_TO_ONE iff the child columns are exactly (as a set) the child's primary key, a unique
 * constraint, or a unique index; otherwise ONE_TO_MANY. The parent end is OPTIONAL iff any child
 * column is nullable. Returns undefined if the foreign key has dangling references.
 */
export function deriveCardinality(model: Model, fk: ForeignKey): DerivedCardinality | undefined {
  const child = findTable(model, fk.childTableId);
  if (!child || !findTable(model, fk.parentTableId)) return undefined;
  const columns = fk.childColumnIds.map((id) => child.columns.find((c) => c.id === id));
  if (columns.some((c) => c === undefined)) return undefined;
  return {
    cardinality: findUniqueKey(child, fk.childColumnIds) ? "ONE_TO_ONE" : "ONE_TO_MANY",
    parentOptionality: columns.some((c) => c?.nullable) ? "OPTIONAL" : "MANDATORY",
  };
}

function columnRef(table: Table | undefined, columnIds: readonly string[]): string {
  const tableName = table?.name || "(unnamed)";
  const names = columnIds.map((id) => table?.columns.find((c) => c.id === id)?.name || "(unnamed)");
  return names.length === 1 ? `${tableName}.${names[0]}` : `${tableName}(${names.join(", ")})`;
}

/**
 * Accessible description, e.g. "order.customer_id references customer.id, one-to-many, mandatory"
 * (contracts/ui-commands.md). Composite keys use "table(a, b)".
 */
export function relationshipLabel(model: Model, fk: ForeignKey): string {
  const child = findTable(model, fk.childTableId);
  const parent = findTable(model, fk.parentTableId);
  const base = `${columnRef(child, fk.childColumnIds)} references ${columnRef(parent, fk.parentColumnIds)}`;
  const derived = deriveCardinality(model, fk);
  if (!derived) return `${base}, broken reference`;
  const cardinality = derived.cardinality === "ONE_TO_ONE" ? "one-to-one" : "one-to-many";
  return `${base}, ${cardinality}, ${derived.parentOptionality.toLowerCase()}`;
}
