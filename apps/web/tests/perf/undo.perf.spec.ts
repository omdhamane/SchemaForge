/**
 * T020 (feature 006; SC-002): undo and redo on the 100-table / 1,000-column fixture respond within
 * 100 ms (p95). Makes 20 changes (keyboard moves of one table), then undoes and redoes each, timing
 * from the key event to the frame after the table has visibly moved. Results go to
 * test-results/undo-perf.json; in CI the perf job is report-only.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { installFsAccessFake, stageFile } from "../e2e/support/fsAccessFake";
import { checkTargets, recordSuite } from "./support/report";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_NAME = "large-100t-1000c.json";
const FIXTURE = readFileSync(
  join(HERE, "../../../../packages/contracts/fixtures/canonical-schema/v1/perf", FIXTURE_NAME),
  "utf8",
);
const OUTPUT = join(HERE, "../../test-results/undo-perf.json");
const mod = process.platform === "darwin" ? "Meta" : "Control";
const CHANGES = 20;
const BUDGET_MS = 100;

/**
 * Arms a timer: from the next keydown to the frame after the given table's node has moved. The
 * node is looked up by table ID on every frame: the canvas renders only visible nodes, so DOM order
 * (and even the element) can change while the view pans.
 */
async function installHarness(page: Page) {
  await page.addInitScript(() => {
    let pending: Promise<number> | null = null;
    (window as unknown as Record<string, unknown>).__undoPerf = {
      arm(tableId: string) {
        const transform = () =>
          document
            .querySelector(`[data-table-id="${tableId}"]`)
            ?.closest<HTMLElement>(".react-flow__node")?.style.transform ?? "";
        const baseline = transform();
        pending = new Promise<number>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error("timed out")), 10_000);
          const onKey = (event: Event) => {
            window.removeEventListener("keydown", onKey, true);
            const start = event.timeStamp;
            const frame = () => {
              if (transform() !== baseline) {
                requestAnimationFrame(() => {
                  clearTimeout(timeout);
                  resolve(performance.now() - start);
                });
              } else requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
          };
          window.addEventListener("keydown", onKey, true);
        });
      },
      result: () => pending,
    };
  });
}

type Harness = { arm(tableId: string): void; result(): Promise<number> };
const arm = (page: Page, tableId: string) =>
  page.evaluate((id) => (window as unknown as { __undoPerf: Harness }).__undoPerf.arm(id), tableId);
const result = (page: Page) =>
  page.evaluate(() => (window as unknown as { __undoPerf: Harness }).__undoPerf.result());

const p95 = (samples: number[]) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
};

test("undo and redo respond within 100 ms on the large fixture (SC-002)", async ({ page }) => {
  await installFsAccessFake(page);
  await installHarness(page);
  await page.goto("/");
  await stageFile(page, FIXTURE_NAME, FIXTURE);
  await page.keyboard.press(`${mod}+O`);
  const canvas = page.getByRole("main", { name: "Schema canvas" });
  await expect(canvas.locator("[data-table-id]").first()).toBeVisible({ timeout: 30_000 });

  // One table, by ID: `.first()` can name another table once the moves have panned the view.
  const tableId = (await canvas.locator("[data-table-id]").first().getAttribute("data-table-id"))!;
  const table = canvas.locator(`[data-table-id="${tableId}"]`);
  await table.focus();
  for (let i = 0; i < CHANGES; i++) await page.keyboard.press("Shift+ArrowRight");

  const undo: number[] = [];
  for (let i = 0; i < CHANGES; i++) {
    await table.focus();
    await arm(page, tableId);
    await page.keyboard.press(`${mod}+Z`);
    undo.push(await result(page));
  }
  const redo: number[] = [];
  for (let i = 0; i < CHANGES; i++) {
    await table.focus();
    await arm(page, tableId);
    await page.keyboard.press(`${mod}+Shift+Z`);
    redo.push(await result(page));
  }

  const report = {
    criterion: "SC-002",
    budgetMs: BUDGET_MS,
    undo: { samplesMs: undo.map(Math.round), p95Ms: Math.round(p95(undo)) },
    redo: { samplesMs: redo.map(Math.round), p95Ms: Math.round(p95(redo)) },
  };
  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, JSON.stringify(report, null, 2));
  const missed = [
    ...(report.undo.p95Ms <= BUDGET_MS
      ? []
      : [`undo p95 ${report.undo.p95Ms} ms > ${BUDGET_MS} ms`]),
    ...(report.redo.p95Ms <= BUDGET_MS
      ? []
      : [`redo p95 ${report.redo.p95Ms} ms > ${BUDGET_MS} ms`]),
  ];
  recordSuite("undo", report, missed);
  checkTargets("undo", missed);
});
