/**
 * Semantic validation engine (T027, FR-070–FR-073). Rule catalog and issue codes:
 * specs/001-visual-schema-editor/contracts/validation-rules.md. Codes are shared with the Python
 * schema engine (feature 003) through the semantic fixtures in packages/contracts.
 *
 * Validation never blocks editing or saving (FR-073); it only reports issues.
 */
import type { Model } from "../model";

export type Severity = "error" | "warning";
export type TargetKind =
  "table" | "column" | "primaryKey" | "uniqueConstraint" | "index" | "foreignKey" | "row";

/** Target kinds of schema elements (everything but a data row, feature 010). */
export type SchemaTargetKind = Exclude<TargetKind, "row">;

export interface Issue {
  /** Stable code, e.g. "SF-V010". */
  code: string;
  severity: Severity;
  targetKind: TargetKind;
  targetId: string;
  /** Table the target belongs to (child table for foreign keys); null if none applies. */
  tableId: string | null;
  /** Feature 010: the cell's column for a data issue (target kind "row"); absent otherwise. */
  columnId?: string | null;
  /** Human-readable message (not part of the cross-engine contract). */
  message: string;
}

export type RuleHit = Omit<Issue, "code" | "severity">;

export interface RuleContext {
  /** IDs of elements flagged by SF-V090 (dangling references). Rules should skip them. */
  readonly brokenIds: ReadonlySet<string>;
}

export interface Rule {
  code: string;
  severity: Severity;
  check(model: Model, ctx: RuleContext): RuleHit[];
}

export interface ValidationEngine {
  register(rule: Rule): void;
  codes(): string[];
  /** Validates the model. Results are memoized per model object (one model per revision). */
  validate(model: Model): Issue[];
}

const CODE_PATTERN = /^SF-V\d{3}$/;
/** Integrity rule whose hits suppress all other rules on the same element. */
const GATING_CODE = "SF-V090";

const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1 };

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Severity (errors first), then tableId, then code, then targetId — code-unit order. */
export function compareIssues(a: Issue, b: Issue): number {
  return (
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
    compareStrings(a.tableId ?? "", b.tableId ?? "") ||
    compareStrings(a.code, b.code) ||
    compareStrings(a.targetId, b.targetId) ||
    compareStrings(a.columnId ?? "", b.columnId ?? "")
  );
}

export function createValidationEngine(initialRules: readonly Rule[] = []): ValidationEngine {
  const rules = new Map<string, Rule>();
  let cache = new WeakMap<Model, Issue[]>();

  const register = (rule: Rule): void => {
    if (!CODE_PATTERN.test(rule.code)) {
      throw new Error(`Rule code "${rule.code}" must match SF-Vnnn`);
    }
    if (rules.has(rule.code)) throw new Error(`Rule ${rule.code} is already registered`);
    rules.set(rule.code, rule);
    cache = new WeakMap();
  };

  initialRules.forEach(register);

  const run = (model: Model): Issue[] => {
    const issues: Issue[] = [];
    const brokenIds = new Set<string>();

    const gate = rules.get(GATING_CODE);
    if (gate) {
      for (const hit of gate.check(model, { brokenIds })) {
        brokenIds.add(hit.targetId);
        issues.push({ code: gate.code, severity: gate.severity, ...hit });
      }
    }

    const ctx: RuleContext = { brokenIds };
    for (const rule of rules.values()) {
      if (rule.code === GATING_CODE) continue;
      for (const hit of rule.check(model, ctx)) {
        if (!brokenIds.has(hit.targetId)) {
          issues.push({ code: rule.code, severity: rule.severity, ...hit });
        }
      }
    }
    return issues.sort(compareIssues);
  };

  return {
    register,
    codes: () => [...rules.keys()].sort(),
    validate(model) {
      const cached = cache.get(model);
      if (cached) return cached;
      const issues = run(model);
      cache.set(model, issues);
      return issues;
    },
  };
}

export interface ValidationSummary {
  errors: number;
  warnings: number;
  valid: boolean;
  /** "Valid", or "N errors, M warnings" (FR-070). */
  label: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function summarize(issues: readonly Issue[]): ValidationSummary {
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.length - errors;
  const valid = issues.length === 0;
  return {
    errors,
    warnings,
    valid,
    label: valid ? "Valid" : `${plural(errors, "error")}, ${plural(warnings, "warning")}`,
  };
}
