/** Key and index rules SF-V050, SF-V051 (T049, FR-030, FR-032, FR-034, FR-037). */
import type { Rule, RuleHit } from "../engine";

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

export const V050: Rule = {
  code: "SF-V050",
  severity: "error",
  check: (model) =>
    model.schema.tables.flatMap((table) => {
      const hits: RuleHit[] = [];
      const check = (
        targetKind: RuleHit["targetKind"],
        element: { id: string; columnIds: readonly string[] } | null,
        label: string,
      ) => {
        if (element && new Set(element.columnIds).size !== element.columnIds.length) {
          hits.push({
            targetKind,
            targetId: element.id,
            tableId: table.id,
            message: `${label} lists a column more than once`,
          });
        }
      };
      check("primaryKey", table.primaryKey, "Primary key");
      table.uniqueConstraints.forEach((u) => check("uniqueConstraint", u, "Unique constraint"));
      table.indexes.forEach((i) => check("index", i, "Index"));
      return hits;
    }),
};

export const V051: Rule = {
  code: "SF-V051",
  severity: "warning",
  check: (model) =>
    model.schema.tables.flatMap((table) =>
      table.indexes.flatMap((index): RuleHit[] => {
        const hit = (message: string): RuleHit[] => [
          { targetKind: "index", targetId: index.id, tableId: table.id, message },
        ];
        if (table.primaryKey && sameList(index.columnIds, table.primaryKey.columnIds)) {
          return hit("Index duplicates the primary key");
        }
        if (table.uniqueConstraints.some((u) => sameList(index.columnIds, u.columnIds))) {
          return hit("Index duplicates a unique constraint");
        }
        if (
          table.indexes.some(
            (other) => other.id < index.id && sameList(index.columnIds, other.columnIds),
          )
        ) {
          return hit("Index duplicates another index");
        }
        return [];
      }),
    ),
};

export const CONSTRAINT_RULES: readonly Rule[] = [V050, V051];
