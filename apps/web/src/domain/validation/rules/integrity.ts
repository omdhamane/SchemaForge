/**
 * Integrity rules SF-V090, SF-V091 (T062, FR-004, FR-045). These cannot arise through editor
 * commands; they protect against hand-edited or third-party files. SF-V090 gates all other rules
 * on the flagged element (validation engine).
 */
import type { Model } from "../../model";
import type { Rule, RuleHit, TargetKind } from "../engine";

/** SF-V090: reference to a non-existent ID, or a column ID of the wrong table. */
export const V090: Rule = {
  code: "SF-V090",
  severity: "error",
  check: (model) => {
    const hits: RuleHit[] = [];
    const tables = new Map(
      model.schema.tables.map((t) => [t.id, new Set(t.columns.map((c) => c.id))]),
    );

    for (const table of model.schema.tables) {
      const own = tables.get(table.id) as Set<string>;
      const check = (
        targetKind: TargetKind,
        element: { id: string; columnIds: readonly string[] } | null,
      ) => {
        if (element && element.columnIds.some((id) => !own.has(id))) {
          hits.push({
            targetKind,
            targetId: element.id,
            tableId: table.id,
            message: "References a column that is not in this table",
          });
        }
      };
      check("primaryKey", table.primaryKey);
      table.uniqueConstraints.forEach((u) => check("uniqueConstraint", u));
      table.indexes.forEach((i) => check("index", i));
    }

    for (const fk of model.schema.foreignKeys) {
      const child = tables.get(fk.childTableId);
      const parent = tables.get(fk.parentTableId);
      const broken =
        !child ||
        !parent ||
        fk.childColumnIds.some((id) => !child.has(id)) ||
        fk.parentColumnIds.some((id) => !parent.has(id));
      if (broken) {
        hits.push({
          targetKind: "foreignKey",
          targetId: fk.id,
          tableId: fk.childTableId,
          message: "Relationship references a missing table or column",
        });
      }
    }
    return hits;
  },
};

/** SF-V091: an ID used by more than one element. Reported once per duplicated ID. */
export const V091: Rule = {
  code: "SF-V091",
  severity: "error",
  check: (model: Model) => {
    const seen = new Set<string>();
    const reported = new Set<string>();
    const hits: RuleHit[] = [];
    const visit = (targetKind: TargetKind, id: string, tableId: string | null) => {
      if (!seen.has(id)) {
        seen.add(id);
      } else if (!reported.has(id)) {
        reported.add(id);
        hits.push({
          targetKind,
          targetId: id,
          tableId,
          message: `ID ${id} is used by more than one element`,
        });
      }
    };
    for (const t of model.schema.tables) {
      visit("table", t.id, t.id);
      t.columns.forEach((c) => visit("column", c.id, t.id));
      if (t.primaryKey) visit("primaryKey", t.primaryKey.id, t.id);
      t.uniqueConstraints.forEach((u) => visit("uniqueConstraint", u.id, t.id));
      t.indexes.forEach((i) => visit("index", i.id, t.id));
    }
    model.schema.foreignKeys.forEach((fk) => visit("foreignKey", fk.id, fk.childTableId));
    return hits;
  },
};

export const INTEGRITY_RULES: readonly Rule[] = [V090, V091];
