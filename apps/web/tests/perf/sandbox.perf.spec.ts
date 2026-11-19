/**
 * SC-001 for the sandbox (feature 005, T080): the 100-table / 1,000-column model, from "Run in
 * sandbox" to the shown result, median of 5 runs under 15 s, against the Compose stack.
 *
 * Local only (needs the stack): set SF_SANDBOX_PERF_BASE_URL, e.g.
 *   SF_SANDBOX_PERF_BASE_URL=http://127.0.0.1:8080 pnpm --filter web perf -g sandbox
 * Without it the test is skipped, so the report-only CI perf job is unaffected. Results go to
 * test-results/sandbox-perf.json. Runs are one after another (one unfinished run per user).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { installFsAccessFake } from "../e2e/support/fsAccessFake";
import { importProject, panel, runButton } from "../e2e/support/sandbox";
import { checkTargets, recordSuite } from "./support/report";

const BASE = process.env.SF_SANDBOX_PERF_BASE_URL;
const OUTPUT = join(import.meta.dirname, "../../test-results/sandbox-perf.json");
const RUNS = 5;
const BUDGET_MS = 15_000;

test.skip(!BASE, "needs the stack: set SF_SANDBOX_PERF_BASE_URL");
test.use({ baseURL: BASE ?? "http://127.0.0.1:8080" });

test("sandbox: the perf model's result is shown within 15 s (median of 5)", async ({ page }) => {
  test.setTimeout(10 * 60_000);
  await installFsAccessFake(page);
  await page.goto("/sign-up");
  await page.getByLabel("Email").fill(`perf-${crypto.randomUUID()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("a long and unusual passphrase");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  await importProject(page, "perf", "large-100t-1000c");

  const samples: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const started = Date.now();
    await runButton(page).click();
    await expect(panel(page).getByRole("status")).toHaveText("Succeeded", { timeout: 60_000 });
    await expect(
      panel(page)
        .getByText(/^Table .+, \d+ columns?$/)
        .first(),
    ).toBeVisible();
    samples.push(Date.now() - started);
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
  }

  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  mkdirSync(join(OUTPUT, ".."), { recursive: true });
  writeFileSync(OUTPUT, `${JSON.stringify({ samples, median, budgetMs: BUDGET_MS }, null, 2)}\n`);
  console.log(`sandbox perf: samples ${samples.join(", ")} ms; median ${median} ms`);
  const missed =
    median < BUDGET_MS ? [] : [`sandbox result: median ${median} ms ≥ ${BUDGET_MS} ms`];
  recordSuite("sandbox", { samples, median, budgetMs: BUDGET_MS }, missed);
  checkTargets("sandbox", missed);
});
