/** Table and column-set rules SF-V010–SF-V012 (T048, FR-021, Edge Cases). */
import type { Rule } from "../engine";

export const V010: Rule = {
  code: "SF-V010",
  severity: "error",
  check: (model) =>
    model.schema.tables.flatMap((table) => {
      const seen = new Map<string, string>();
      const sorted = [...table.columns].sort((a, b) => (a.id < b.id ? -1 : 1));
      return sorted.flatMap((column) => {
        const key = column.name.toLowerCase();
        if (!seen.has(key)) {
          seen.set(key, column.id);
          return [];
        }
        return [
          {
            targetKind: "column" as const,
            targetId: column.id,
            tableId: table.id,
            message: `Column name "${column.name}" is already used in table "${table.name}"`,
          },
        ];
      });
    }),
};

export const V011: Rule = {
  code: "SF-V011",
  severity: "warning",
  check: (model) =>
    model.schema.tables
      .filter((t) => t.columns.length === 0)
      .map((t) => ({
        targetKind: "table" as const,
        targetId: t.id,
        tableId: t.id,
        message: "Table has no columns",
      })),
};

export const V012: Rule = {
  code: "SF-V012",
  severity: "warning",
  check: (model) =>
    model.schema.tables
      .filter((t) => t.columns.length > 0 && t.primaryKey === null)
      .map((t) => ({
        targetKind: "table" as const,
        targetId: t.id,
        tableId: t.id,
        message: "Table has no primary key",
      })),
};

export const TABLE_RULES: readonly Rule[] = [V010, V011, V012];
