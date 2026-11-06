/**
 * All semantic rules (contracts/validation-rules.md). Rules are added by the user-story phases:
 * names/tables/columns/constraints in US1 (T048, T049), foreign keys and integrity in US2 (T062).
 */
import { createValidationEngine, type Rule, type ValidationEngine } from "../engine";

export const ALL_RULES: readonly Rule[] = [];

/** The engine used by the editor, with every implemented rule registered. */
export function createDefaultValidationEngine(): ValidationEngine {
  return createValidationEngine(ALL_RULES);
}
