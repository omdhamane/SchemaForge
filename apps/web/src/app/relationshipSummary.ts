/**
 * The relationship dialog's plain-language summary (feature 006, T048; FR-023, research R7,
 * Constitution VIII.4): "Each order belongs to one user; a user can have many orders". A nullable
 * child column makes it "zero or one". It says "at most one" only when the child columns are
 * themselves unique (a primary key, unique constraint or unique index on exactly those columns);
 * it never states a cardinality the constraints don't enforce.
 */
import { findTable, type Model } from "@/domain/model";

const plural = (name: string) => (/s$/i.test(name) ? name : `${name}s`);

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

export function relationshipSummary(
  model: Model,
  input: { childTableId: string; childColumnIds: readonly string[]; parentTableId: string },
): string | null {
  const child = findTable(model, input.childTableId);
  const parent = findTable(model, input.parentTableId);
  if (!child || !parent || input.childColumnIds.length === 0) return null;
  const childName = child.name || "(unnamed)";
  const parentName = parent.name || "(unnamed)";
  const columns = input.childColumnIds.map((id) => child.columns.find((c) => c.id === id));
  if (columns.some((c) => c === undefined)) return null;
  const nullable = columns.some((c) => c!.nullable);
  const unique =
    (child.primaryKey !== null && sameSet(child.primaryKey.columnIds, input.childColumnIds)) ||
    child.uniqueConstraints.some((u) => sameSet(u.columnIds, input.childColumnIds)) ||
    child.indexes.some((i) => i.unique && sameSet(i.columnIds, input.childColumnIds));
  const belongs = nullable ? `zero or one ${parentName}` : `one ${parentName}`;
  const many = unique ? `at most one ${childName}` : `many ${plural(childName)}`;
  return `Each ${childName} belongs to ${belongs}; a ${parentName} can have ${many}.`;
}
