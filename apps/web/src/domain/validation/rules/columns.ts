/**
 * Column rules SF-V020–SF-V022, SF-V030–SF-V033, SF-V040–SF-V041
 * (T049, FR-022, FR-023, FR-024, FR-031, Edge Cases).
 */
import { acceptsLength, acceptsPrecisionScale, isIntegerType } from "../../dataTypes";
import { classifyDefault } from "../../defaults";
import type { Column, Model, Table } from "../../model";
import type { Rule, RuleHit } from "../engine";

function columnRule(
  code: string,
  severity: Rule["severity"],
  test: (column: Column, table: Table) => string | null,
): Rule {
  return {
    code,
    severity,
    check: (model: Model) =>
      model.schema.tables.flatMap((table) =>
        table.columns.flatMap((column): RuleHit[] => {
          const message = test(column, table);
          return message
            ? [{ targetKind: "column", targetId: column.id, tableId: table.id, message }]
            : [];
        }),
      ),
  };
}

export const V020 = columnRule("SF-V020", "error", (c) =>
  c.length !== null && !acceptsLength(c.dataType)
    ? `Type ${c.dataType} does not take a length`
    : null,
);

export const V021 = columnRule("SF-V021", "error", (c) =>
  (c.precision !== null || c.scale !== null) && !acceptsPrecisionScale(c.dataType)
    ? `Type ${c.dataType} does not take precision or scale`
    : null,
);

export const V022 = columnRule("SF-V022", "error", (c) => {
  if (!acceptsPrecisionScale(c.dataType) || c.scale === null) return null;
  if (c.precision === null) return "Scale is set without precision";
  return c.scale > c.precision
    ? `Scale (${c.scale}) is greater than precision (${c.precision})`
    : null;
});

export const V030 = columnRule("SF-V030", "error", (c, t) =>
  c.nullable && t.primaryKey?.columnIds.includes(c.id)
    ? "Primary key column must be NOT NULL"
    : null,
);

export const V031 = columnRule("SF-V031", "error", (c) =>
  c.identity && !isIntegerType(c.dataType)
    ? `Identity is only allowed on smallint, integer, or bigint (not ${c.dataType})`
    : null,
);

export const V032 = columnRule("SF-V032", "error", (c) =>
  c.identity && c.nullable ? "Identity column must be NOT NULL" : null,
);

export const V033 = columnRule("SF-V033", "error", (c) =>
  c.identity && c.default !== null ? "Identity column cannot have a default" : null,
);

export const V040 = columnRule("SF-V040", "error", (c) =>
  c.default !== null && classifyDefault(c.default, c).kind === "notAllowed"
    ? `Default "${c.default}" is not an allowed literal or expression`
    : null,
);

export const V041 = columnRule("SF-V041", "error", (c) =>
  c.default !== null && classifyDefault(c.default, c).kind === "typeMismatch"
    ? `Default "${c.default}" does not match type ${c.dataType}${c.nullable ? "" : " (NOT NULL)"}`
    : null,
);

export const COLUMN_RULES: readonly Rule[] = [V020, V021, V022, V030, V031, V032, V033, V040, V041];
