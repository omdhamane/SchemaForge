/**
 * SC-001 for SQL export (feature 003, T084): the preview shows the complete script within 1 s for
 * the 100-table / 1,000-column model (p95), and within 300 ms for the fixtures (p95), measured in
 * the browser from the click to the script being shown, against the Compose stack.
 *
 * Local only (needs the stack): set SF_SQL_PERF_BASE_URL, e.g.
 *   SF_SQL_PERF_BASE_URL=http://127.0.0.1:8080 pnpm --filter web perf -g "SQL export"
 * Without it the test is skipped, so the report-only CI perf job is unaffected. Results go to
 * test-results/sql-perf.json. Clicks are one second apart (T084 diagnosis: back-to-back clicks
 * mostly measure the previous request still being served), which also keeps the run under the
 * gateway's default limit of 60 requests per minute.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { installFsAccessFake, stageFile } from "../e2e/support/fsAccessFake";
import { checkTargets, recordSuite } from "./support/report";

const BASE = process.env.SF_SQL_PERF_BASE_URL;
const FIXTURES = join(
  import.meta.dirname,
  "../../../../packages/contracts/fixtures/canonical-schema/v1",
);
const OUTPUT = join(import.meta.dirname, "../../test-results/sql-perf.json");

const header = (page: Page) => page.getByRole("banner");
const dialog = (page: Page) => page.getByRole("dialog", { name: "Generate SQL" });
const script = (page: Page) => dialog(page).getByRole("textbox", { name: "Generated SQL" });

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
}

async function open(page: Page, path: string, name: string): Promise<void> {
  await stageFile(page, name, readFileSync(join(FIXTURES, path), "utf8"));
  await header(page).getByRole("button", { name: "Open" }).click();
  await expect(header(page).getByText(name)).toBeVisible();
}

/**
 * Click → complete script shown, in ms, `runs` times. Timed inside the page: the click handler's
 * timestamp to the first animation frame in which the text area holds the whole script.
 * (`expect(...).toHaveValue` re-checks on a back-off schedule of 100/250/500/1000 ms, which
 * quantizes the result.)
 */
async function measure(page: Page, runs: number): Promise<number[]> {
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    await page.evaluate(() => {
      const button = [...document.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Generate SQL",
      )!;
      button.addEventListener(
        "click",
        () => ((window as unknown as { __clickAt: number }).__clickAt = performance.now()),
        { once: true, capture: true },
      );
    });
    await header(page).getByRole("button", { name: "Generate SQL" }).click();
    const elapsed = await page.waitForFunction(
      () => {
        const area = document.querySelector<HTMLTextAreaElement>("#sql-export-script");
        return area?.value.endsWith("COMMIT;\n")
          ? performance.now() - (window as unknown as { __clickAt: number }).__clickAt
          : null;
      },
      undefined,
      { polling: "raf", timeout: 10_000 },
    );
    samples.push(Math.round((await elapsed.jsonValue()) as number));
    await expect(script(page)).toHaveValue(/COMMIT;\n$/);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    // A person reads the script before generating again; back-to-back clicks measure a queue.
    await page.waitForTimeout(1000);
  }
  return samples;
}

test("SQL export: preview times against the stack (SC-001)", async ({ page }) => {
  test.skip(!BASE, "set SF_SQL_PERF_BASE_URL to the running stack's editor URL");
  await installFsAccessFake(page);
  await page.goto(BASE!);

  await open(page, "perf/large-100t-1000c.json", "large.schemaforge.json");
  await measure(page, 1); // warm-up
  const large = await measure(page, 20);

  const fixtures: number[] = [];
  for (const name of ["junction-table", "cycles-multiple", "types-modifiers"]) {
    await open(page, `valid/${name}.json`, `${name}.schemaforge.json`);
    fixtures.push(...(await measure(page, 10)));
  }

  const result = {
    measuredAt: new Date().toISOString(),
    baseUrl: BASE,
    large100Tables: {
      runs: large.length,
      p95Ms: p95(large),
      maxMs: Math.max(...large),
      samples: large,
    },
    fixtures: { runs: fixtures.length, p95Ms: p95(fixtures), maxMs: Math.max(...fixtures) },
    targets: { large100TablesP95Ms: 1000, fixturesP95Ms: 300 },
  };
  mkdirSync(join(OUTPUT, ".."), { recursive: true });
  writeFileSync(OUTPUT, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result));
  const missed = [
    ...(result.large100Tables.p95Ms <= 1000
      ? []
      : [`SQL export, 100 tables: p95 ${result.large100Tables.p95Ms} ms > 1000 ms`]),
    ...(result.fixtures.p95Ms <= 300
      ? []
      : [`SQL export, fixtures: p95 ${result.fixtures.p95Ms} ms > 300 ms`]),
  ];
  recordSuite("sqlExport", result, missed);
  checkTargets("SQL export", missed);
});
