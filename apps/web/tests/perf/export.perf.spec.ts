/**
 * T028 (feature 008, SC-001): the 100-table / 1,000-column model exports as SVG and as PNG 1x of
 * the whole diagram in under 3 s each, from Export to the download starting; p95 of 5 runs.
 * Misses are reported through support/report.ts (warnings in CI, failures locally).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  chooseOptions,
  exportDialog,
  openModel,
  startEditor,
  type ModelJson,
} from "../e2e/support/imageExport";
import { checkTargets, recordSuite } from "./support/report";

const BUDGET_MS = 3000;
const RUNS = 5;
const MODEL = JSON.parse(
  readFileSync(
    join(
      import.meta.dirname,
      "../../../../packages/contracts/fixtures/canonical-schema/v1/perf/large-100t-1000c.json",
    ),
    "utf8",
  ),
) as ModelJson;

async function timeExport(page: Page): Promise<number> {
  const pending = page.waitForEvent("download");
  const started = Date.now();
  await exportDialog(page).getByRole("button", { name: "Export" }).click();
  await pending;
  const elapsed = Date.now() - started;
  await expect(exportDialog(page)).toBeHidden();
  return elapsed;
}

const p95 = (samples: number[]) =>
  [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]!;

test("SC-001 — export the 100-table model as SVG and PNG 1x within 3 s", async ({ page }) => {
  await startEditor(page);
  await openModel(page, "large-100t-1000c.json", MODEL);
  const result: Record<string, { samplesMs: number[]; p95Ms: number }> = {};
  for (const format of ["SVG", "PNG"] as const) {
    const samples: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      await chooseOptions(page, {
        format,
        area: "Whole diagram",
        ...(format === "PNG" ? { scale: "1x" as const, background: "White" as const } : {}),
      });
      samples.push(await timeExport(page));
    }
    result[format.toLowerCase()] = { samplesMs: samples, p95Ms: p95(samples) };
  }
  const missed = Object.entries(result)
    .filter(([, r]) => r.p95Ms > BUDGET_MS)
    .map(([format, r]) => `Export ${format} p95 ${r.p95Ms} ms > ${BUDGET_MS} ms`);
  recordSuite("imageExport", result, missed);
  checkTargets("Image export", missed);
});
