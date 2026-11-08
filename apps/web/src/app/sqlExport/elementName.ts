/**
 * Human-readable name of the element an issue points at, for the refusal list (FR-004):
 * `table`, `table.column`, or a constraint's explicit or derived name.
 */
import type { Model } from "@/domain/model";
import { deriveNames, displayName } from "@/domain/naming";
import type { Issue } from "@/domain/validation/engine";

export function elementName(model: Model, issue: Issue): string {
  const tables = model.schema.tables;
  const table = tables.find((t) => t.id === issue.tableId);
  const tableName = table?.name ?? "";
  switch (issue.targetKind) {
    case "table":
      return tables.find((t) => t.id === issue.targetId)?.name ?? issue.targetId;
    case "column": {
      const column = table?.columns.find((c) => c.id === issue.targetId);
      return column ? `${tableName}.${column.name}` : issue.targetId;
    }
    default: {
      const element =
        tables
          .flatMap((t) => [
            ...(t.primaryKey ? [t.primaryKey] : []),
            ...t.uniqueConstraints,
            ...t.indexes,
          ])
          .find((e) => e.id === issue.targetId) ??
        model.schema.foreignKeys.find((fk) => fk.id === issue.targetId);
      return element ? displayName(deriveNames(model), element) : issue.targetId;
    }
  }
}
