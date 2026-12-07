/**
 * All semantic rules (contracts/validation-rules.md). Rules are added by the user-story phases:
 * names/tables/columns/constraints in US1 (T048, T049), foreign keys and integrity in US2 (T062).
 */
import { createValidationEngine, type Rule, type ValidationEngine } from "../engine";
import { COLUMN_RULES } from "./columns";
import { CONSTRAINT_RULES } from "./constraints";
import { DATA_RULES } from "./data";
import { FOREIGN_KEY_RULES } from "./foreignKeys";
import { INTEGRITY_RULES } from "./integrity";
import { NAME_RULES } from "./names";
import { TABLE_RULES } from "./tables";

export const ALL_RULES: readonly Rule[] = [
  ...NAME_RULES,
  ...TABLE_RULES,
  ...COLUMN_RULES,
  ...CONSTRAINT_RULES,
  ...FOREIGN_KEY_RULES,
  ...INTEGRITY_RULES,
  ...DATA_RULES,
];

/** The engine used by the editor, with every implemented rule registered. */
export function createDefaultValidationEngine(): ValidationEngine {
  return createValidationEngine(ALL_RULES);
}
