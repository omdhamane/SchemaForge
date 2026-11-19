/**
 * How the performance suites report missed targets.
 *
 * - Locally (no `CI=true`): a missed target fails the test, as the budgets are defined for the
 *   reference developer laptop (spec Assumptions; pass/fail evidence, T105).
 * - In CI (`CI=true`), where the "Performance (report-only)" job runs on shared runners: each missed
 *   target is written as a GitHub warning annotation (`::warning …::`) and recorded in
 *   test-results/perf.json (the uploaded artifact), and the test passes. The budgets themselves are
 *   the same in both cases.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";

export const PERF_JSON = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../test-results/perf.json",
);

export const reportOnly = (): boolean => process.env.CI === "true";

/** A GitHub annotation line; `%`, CR and LF are escaped as the workflow-command syntax requires. */
const escapeData = (text: string) =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
const escapeProperty = (text: string) =>
  escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C");

export function warningAnnotation(suite: string, message: string): string {
  return `::warning title=${escapeProperty(`Performance target missed (${suite})`)}::${escapeData(message)}`;
}

/**
 * Merges a suite's result and missed targets into perf.json (`suites.<suite>`), keeping what other
 * suites wrote. The main suite (perf.spec.ts) writes the file itself and passes its misses in.
 */
export function recordSuite(suite: string, result: unknown, missed: readonly string[]): void {
  let report: Record<string, unknown> = {};
  if (existsSync(PERF_JSON)) {
    try {
      report = JSON.parse(readFileSync(PERF_JSON, "utf8")) as Record<string, unknown>;
    } catch {
      report = {};
    }
  }
  const suites = (report.suites as Record<string, unknown> | undefined) ?? {};
  suites[suite] = { result, missed, pass: missed.length === 0 };
  report.suites = suites;
  mkdirSync(dirname(PERF_JSON), { recursive: true });
  writeFileSync(PERF_JSON, `${JSON.stringify(report, null, 2)}\n`);
}

/**
 * Checks a suite's targets: fails locally on any miss; in CI writes warnings and passes. The
 * caller records the result in perf.json (`recordSuite`, or perf.spec.ts's own report).
 */
export function checkTargets(suite: string, missed: readonly string[]): void {
  if (reportOnly()) {
    // Straight to stdout, one line each, so the runner sees the workflow commands.
    for (const message of missed) process.stdout.write(`${warningAnnotation(suite, message)}\n`);
    return;
  }
  expect(missed, `missed performance targets (${suite})`).toEqual([]);
}
