/** Foreign-key commands (T061, FR-040–FR-045). */
import { defineCommand } from "./core";
import { normalizeOptionalName, ok, reject } from "./helpers";
import { baseTypeOf } from "../dataTypes";
import { findUniqueKey, uniqueKeys } from "../keys";
import { findForeignKey, findTable, type ForeignKey, type Model } from "../model";
import { deriveNames, displayName } from "../naming";

type Action = ForeignKey["onDelete"];

export interface NewForeignKey {
  childTableId: string;
  childColumnIds: readonly string[];
  parentTableId: string;
  parentColumnIds: readonly string[];
  onDelete?: Action;
  onUpdate?: Action;
  name?: string | null;
}

/**
 * Reason a foreign key cannot be created (FR-041), or null if it can. Mirrors SF-V060 (counts),
 * SF-V061 (parent columns must be the column set of a PK, UQ, or unique index), and SF-V062
 * (paired base types). Children and parents are paired in the given order.
 */
export function checkForeignKey(model: Model, input: NewForeignKey): string | null {
  const child = findTable(model, input.childTableId);
  const parent = findTable(model, input.parentTableId);
  if (!child) return "Child table not found";
  if (!parent) return "Parent table not found";
  if (input.childColumnIds.length === 0 || input.parentColumnIds.length === 0) {
    return "A relationship needs at least one column on each side";
  }
  if (new Set(input.childColumnIds).size !== input.childColumnIds.length) {
    return "A child column cannot appear more than once";
  }
  const childColumns = input.childColumnIds.map((id) => child.columns.find((c) => c.id === id));
  const parentColumns = input.parentColumnIds.map((id) => parent.columns.find((c) => c.id === id));
  if (childColumns.some((c) => !c)) return `Column is not in table ${child.name || "(unnamed)"}`;
  if (parentColumns.some((c) => !c)) return `Column is not in table ${parent.name || "(unnamed)"}`;
  if (input.childColumnIds.length !== input.parentColumnIds.length) {
    return "The number of columns must match on both sides";
  }
  if (!findUniqueKey(parent, input.parentColumnIds)) {
    return `The referenced columns of ${parent.name || "(unnamed)"} must be its primary key, a unique constraint, or a unique index`;
  }
  for (let i = 0; i < childColumns.length; i++) {
    const c = childColumns[i];
    const p = parentColumns[i];
    if (c && p && baseTypeOf(c.dataType) !== baseTypeOf(p.dataType)) {
      return `${c.name} (${c.dataType}) and ${p.name} (${p.dataType}) have incompatible types`;
    }
  }
  return null;
}

/** Creates a foreign key; blocked with a reason when `checkForeignKey` fails (FR-040, FR-041). */
export function createForeignKey(input: NewForeignKey) {
  return defineCommand("fk.create", (model, { ids }) => {
    const problem = checkForeignKey(model, input);
    if (problem) return reject(problem);
    const [firstChild, ...restChild] = input.childColumnIds as [string, ...string[]];
    const [firstParent, ...restParent] = input.parentColumnIds as [string, ...string[]];
    const fk: ForeignKey = {
      id: ids.newId("fk"),
      name: normalizeOptionalName(input.name),
      childTableId: input.childTableId,
      childColumnIds: [firstChild, ...restChild],
      parentTableId: input.parentTableId,
      parentColumnIds: [firstParent, ...restParent],
      onDelete: input.onDelete ?? "NO ACTION",
      onUpdate: input.onUpdate ?? "NO ACTION",
    };
    return ok({
      ...model,
      schema: { ...model.schema, foreignKeys: [...model.schema.foreignKeys, fk] },
    });
  });
}

/**
 * Edits a foreign key's actions and name (FR-043, FR-044). Any action may be chosen; SET NULL and
 * SET DEFAULT problems are reported by validation (SF-V063, SF-V064), not blocked.
 */
export function updateForeignKey(
  fkId: string,
  patch: { onDelete?: Action; onUpdate?: Action; name?: string | null },
) {
  return defineCommand("fk.edit", (model) => {
    const current = findForeignKey(model, fkId);
    if (!current) return reject("Relationship not found");
    const next: ForeignKey = {
      ...current,
      onDelete: patch.onDelete ?? current.onDelete,
      onUpdate: patch.onUpdate ?? current.onUpdate,
      name: "name" in patch ? normalizeOptionalName(patch.name) : current.name,
    };
    if (
      next.onDelete === current.onDelete &&
      next.onUpdate === current.onUpdate &&
      next.name === current.name
    ) {
      return ok(model);
    }
    return ok({
      ...model,
      schema: {
        ...model.schema,
        foreignKeys: model.schema.foreignKeys.map((fk) => (fk.id === fkId ? next : fk)),
      },
    });
  });
}

export function deleteForeignKey(fkId: string) {
  return defineCommand("fk.delete", (model) => {
    if (!findForeignKey(model, fkId)) return reject("Relationship not found");
    return ok({
      ...model,
      schema: {
        ...model.schema,
        foreignKeys: model.schema.foreignKeys.filter((fk) => fk.id !== fkId),
      },
    });
  });
}

export interface ParentKeyCandidate {
  kind: "primaryKey" | "uniqueConstraint" | "index";
  id: string;
  columnIds: readonly string[];
  /** e.g. "Primary key customer_pkey (id)". */
  label: string;
}

const KIND_LABEL = {
  primaryKey: "Primary key",
  uniqueConstraint: "Unique constraint",
  index: "Unique index",
} as const;

/** Keys of a parent table that a foreign key may reference, for the relationship form. */
export function parentKeyCandidates(model: Model, parentTableId: string): ParentKeyCandidate[] {
  const parent = findTable(model, parentTableId);
  if (!parent) return [];
  const names = deriveNames(model);
  return uniqueKeys(parent).map((key) => {
    const columns = key.columnIds
      .map((id) => parent.columns.find((c) => c.id === id)?.name ?? id)
      .join(", ");
    return {
      kind: key.kind,
      id: key.id,
      columnIds: key.columnIds,
      label: `${KIND_LABEL[key.kind]} ${displayName(names, key)} (${columns})`,
    };
  });
}
