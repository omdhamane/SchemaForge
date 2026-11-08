/**
 * Foreign-key rules SF-V060–SF-V064 (T062, FR-041, FR-042, FR-046, Edge Cases). Foreign keys with
 * dangling references are flagged by SF-V090 and skipped here (lookups are defensive anyway).
 */
import { baseTypeOf } from "../../dataTypes";
import { findUniqueKey } from "../../keys";
import { findTable, type Column, type ForeignKey, type Model, type Table } from "../../model";
import type { Rule, RuleHit } from "../engine";

interface Resolved {
  fk: ForeignKey;
  child: Table;
  parent: Table;
  childColumns: Column[];
  parentColumns: Column[];
}

/** Foreign keys whose tables and columns all exist. */
function resolved(model: Model): Resolved[] {
  return model.schema.foreignKeys.flatMap((fk) => {
    const child = findTable(model, fk.childTableId);
    const parent = findTable(model, fk.parentTableId);
    if (!child || !parent) return [];
    const childColumns = fk.childColumnIds.map((id) => child.columns.find((c) => c.id === id));
    const parentColumns = fk.parentColumnIds.map((id) => parent.columns.find((c) => c.id === id));
    if (childColumns.some((c) => !c) || parentColumns.some((c) => !c)) return [];
    return [
      {
        fk,
        child,
        parent,
        childColumns: childColumns as Column[],
        parentColumns: parentColumns as Column[],
      },
    ];
  });
}

function fkRule(code: string, test: (r: Resolved) => string | null): Rule {
  return {
    code,
    severity: "error",
    check: (model) =>
      resolved(model).flatMap((r): RuleHit[] => {
        const message = test(r);
        return message
          ? [{ targetKind: "foreignKey", targetId: r.fk.id, tableId: r.fk.childTableId, message }]
          : [];
      }),
  };
}

const hasAction = (fk: ForeignKey, action: ForeignKey["onDelete"]) =>
  fk.onDelete === action || fk.onUpdate === action;

export const V060 = fkRule("SF-V060", ({ fk }) =>
  fk.childColumnIds.length !== fk.parentColumnIds.length
    ? `Relationship has ${fk.childColumnIds.length} child and ${fk.parentColumnIds.length} parent columns`
    : null,
);

export const V061 = fkRule("SF-V061", ({ fk, parent }) =>
  findUniqueKey(parent, fk.parentColumnIds)
    ? null
    : `Referenced columns of ${parent.name || "(unnamed)"} are not its primary key, a unique constraint, or a unique index`,
);

export const V062 = fkRule("SF-V062", ({ childColumns, parentColumns }) => {
  for (let i = 0; i < Math.min(childColumns.length, parentColumns.length); i++) {
    const c = childColumns[i] as Column;
    const p = parentColumns[i] as Column;
    if (baseTypeOf(c.dataType) !== baseTypeOf(p.dataType)) {
      return `${c.name} (${c.dataType}) and ${p.name} (${p.dataType}) have incompatible types`;
    }
  }
  return null;
});

export const V063 = fkRule("SF-V063", ({ fk, childColumns }) =>
  hasAction(fk, "SET NULL") && childColumns.some((c) => !c.nullable)
    ? "SET NULL needs every child column to be nullable"
    : null,
);

export const V064 = fkRule("SF-V064", ({ fk, childColumns }) =>
  hasAction(fk, "SET DEFAULT") && childColumns.some((c) => c.default === null)
    ? "SET DEFAULT needs a default value on every child column"
    : null,
);

export const FOREIGN_KEY_RULES: readonly Rule[] = [V060, V061, V062, V063, V064];
