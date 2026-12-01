/**
 * T041 (feature 007; SC-003): a 1 MB script (the golden composite-fk script repeated with renamed
 * tables, several thousand tables and columns in all) is read through the gateway in under 2 s,
 * p95 of 10 runs.
 *
 * Needs the stack: set SF_SQL_IMPORT_PERF_BASE_URL (for example http://127.0.0.1:8090). Without
 * it the test is skipped, so the report-only CI perf job is unaffected. Misses are reported
 * through support/report.ts (warnings in CI, failures locally).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { checkTargets, recordSuite } from "./support/report";

const BASE = process.env.SF_SQL_IMPORT_PERF_BASE_URL;
const BUDGET_MS = 2000;
const RUNS = 10;

test.skip(!BASE, "needs the stack: set SF_SQL_IMPORT_PERF_BASE_URL");

function script(): string {
  const golden = readFileSync(
    join(
      import.meta.dirname,
      "../../../../packages/contracts/fixtures/sql/v1/valid/composite-fk.sql",
    ),
    "utf8",
  );
  const parts: string[] = [];
  let size = 0;
  for (let i = 0; size < 1024 * 1024 - golden.length * 2; i++) {
    const copy = golden
      .replaceAll("order_line", `order_line_${i}`)
      .replaceAll("shipment", `shipment_${i}`);
    parts.push(copy);
    size += Buffer.byteLength(copy);
  }
  return parts.join("\n");
}

test("SQL import: a 1 MB script within 2 s through the gateway (SC-003)", async ({ request }) => {
  const body = script();
  const samples: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now();
    const response = await request.post(`${BASE}/api/v1/import-sql`, {
      data: body,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
    samples.push(performance.now() - started);
    expect(response.status()).toBe(200);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const p95 = Math.round(sorted[Math.ceil(RUNS * 0.95) - 1]!);
  const result = { bytes: Buffer.byteLength(body), samplesMs: samples.map(Math.round), p95Ms: p95 };
  const missed = p95 <= BUDGET_MS ? [] : [`SQL import p95 ${p95} ms > ${BUDGET_MS} ms`];
  recordSuite("sqlImport", result, missed);
  checkTargets("SQL import", missed);
});
