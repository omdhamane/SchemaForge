/**
 * T100 — performance suite (SC-003 – SC-005, Constitution V.8). Opens the 100-table / 1,000-column
 * fixture in the production build and measures, in the page, from the input event's timestamp to
 * the first painted frame that shows the result:
 *
 * - SC-004: open → the visible part of the model is rendered with its validation status (≤ 3 s)
 * - SC-005: auto-layout duration (≤ 2 s) and overlapping tables afterwards (0)
 * - SC-003: pan, zoom, drag and select respond visibly (≤ 100 ms); a column edit updates the
 *   canvas and the validation status (≤ 500 ms)
 *
 * Each latency is sampled several times after a warm-up; the worst sample must meet the budget.
 * Results go to test-results/perf.json. The last test fails when any target is missed. In CI the
 * perf job is report-only; the pass/fail evidence is a run on the reference laptop (T105).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { installFsAccessFake, savedFiles, stageFile } from "../e2e/support/fsAccessFake";
import { checkTargets } from "./support/report";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_NAME = "large-100t-1000c.json";
const FIXTURE = readFileSync(
  join(HERE, "../../../../packages/contracts/fixtures/canonical-schema/v1/perf", FIXTURE_NAME),
  "utf8",
);
const OUTPUT = join(HERE, "../../test-results/perf.json");
const mod = process.platform === "darwin" ? "Meta" : "Control";

interface Metric {
  id: string;
  criterion: "SC-003" | "SC-004" | "SC-005";
  description: string;
  budgetMs: number | null;
  samplesMs: number[];
  medianMs: number;
  worstMs: number;
  pass: boolean | null;
}
const metrics: Metric[] = [];
const counts: Record<string, number> = {};
let browserVersion = "";

function record(
  id: string,
  criterion: Metric["criterion"],
  description: string,
  budgetMs: number | null,
  samples: number[],
) {
  const sorted = [...samples].sort((a, b) => a - b);
  const medianMs = Math.round(sorted[Math.floor(sorted.length / 2)]! * 10) / 10;
  const worstMs = Math.round(sorted.at(-1)! * 10) / 10;
  metrics.push({
    id,
    criterion,
    description,
    budgetMs,
    samplesMs: samples.map((s) => Math.round(s * 10) / 10),
    medianMs,
    worstMs,
    pass: budgetMs === null ? null : worstMs <= budgetMs,
  });
}

/**
 * In-page timing harness. `arm` waits for the first matching input event (its timeStamp is the
 * start), then checks a named condition every animation frame; the end is the frame after the
 * condition first holds, i.e. once the result has been painted. Conditions are named, not
 * passed as code, because the production CSP forbids eval.
 */
async function installHarness(page: Page) {
  await page.addInitScript(() => {
    type Kind = "rendered" | "viewport" | "nodeMoved" | "selected" | "dirty" | "columnEdited";
    interface Armed {
      start: number | null;
      done: Promise<number>;
    }
    const viewport = () =>
      document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "";
    const nodeWrapper = (name: string) =>
      [...document.querySelectorAll<HTMLElement>("[data-table-id]")]
        .find((n) => n.getAttribute("aria-label")?.startsWith(`Table ${name},`))
        ?.closest<HTMLElement>(".react-flow__node") ?? null;
    const badge = () =>
      document.querySelector('[aria-label^="Validation:"]')?.getAttribute("aria-label") ?? "";
    const armed: Record<string, Armed> = {};

    (window as unknown as Record<string, unknown>).__perf = {
      arm(name: string, kind: Kind, startEvent: string, param = "") {
        const baseline = {
          viewport: viewport(),
          node: nodeWrapper(param)?.style.transform ?? "",
          badge: badge(),
          text: nodeWrapper(param)?.querySelector("ul")?.textContent ?? "",
        };
        let lastCount = -1;
        const check = (): boolean => {
          switch (kind) {
            case "rendered": {
              const nodes = [...document.querySelectorAll<HTMLElement>(".react-flow__node")];
              const ready =
                document.querySelector("header")?.textContent?.includes(param) === true &&
                nodes.length > 0 &&
                nodes.every((n) => getComputedStyle(n).visibility === "visible") &&
                badge() !== "";
              const stable = ready && nodes.length === lastCount;
              lastCount = ready ? nodes.length : -1;
              return stable;
            }
            case "viewport":
              return viewport() !== baseline.viewport;
            case "nodeMoved":
              return (nodeWrapper(param)?.style.transform ?? "") !== baseline.node;
            case "selected":
              return (
                (document.getElementById("properties-table-name") as HTMLInputElement | null)
                  ?.value === param
              );
            case "dirty":
              return /unsaved changes/i.test(document.querySelector("header")?.textContent ?? "");
            case "columnEdited":
              return (
                badge() !== baseline.badge &&
                (nodeWrapper(param)?.querySelector("ul")?.textContent ?? "") !== baseline.text
              );
          }
        };
        const entry: Armed = { start: null, done: Promise.resolve(0) };
        entry.done = new Promise<number>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error(`${name}: timed out`)), 20_000);
          const onEvent = (event: Event) => {
            if (entry.start !== null) return;
            entry.start = event.timeStamp;
            window.removeEventListener(startEvent, onEvent, true);
            const frame = () => {
              if (check()) {
                requestAnimationFrame(() => {
                  const end = performance.now();
                  clearTimeout(timeout);
                  performance.measure(name, { start: entry.start!, end });
                  resolve(end - entry.start!);
                });
              } else requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
          };
          window.addEventListener(startEvent, onEvent, true);
        });
        armed[name] = entry;
      },
      result(name: string) {
        return armed[name]!.done;
      },
    };
  });
}

type Harness = {
  arm(name: string, kind: string, startEvent: string, param?: string): void;
  result(name: string): Promise<number>;
};
const arm = (page: Page, name: string, kind: string, startEvent: string, param = "") =>
  page.evaluate(
    ([n, k, e, p]) => (window as unknown as { __perf: Harness }).__perf.arm(n!, k!, e!, p),
    [name, kind, startEvent, param],
  );
const result = (page: Page, name: string) =>
  page.evaluate((n) => (window as unknown as { __perf: Harness }).__perf.result(n), name);

const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const settle = (page: Page) =>
  page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))),
  );

/** Opens the fixture with Ctrl/Cmd+O and returns the time to the rendered model. */
async function openFixture(page: Page, label: string): Promise<number> {
  await stageFile(page, FIXTURE_NAME, FIXTURE);
  await arm(page, label, "rendered", "keydown", FIXTURE_NAME);
  await page.keyboard.press(`${mod}+O`);
  return result(page, label);
}

async function freshEditor(page: Page) {
  await installFsAccessFake(page);
  await installHarness(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "SchemaForge" })).toBeVisible();
}

/** Names of tables fully on screen and clear of the minimap and zoom controls (bottom corners). */
const visibleTableNames = async (page: Page, n: number) => {
  const box = (await canvas(page).boundingBox())!;
  return canvas(page)
    .locator("[data-table-id]")
    .evaluateAll(
      (els, { count, area }) =>
        els
          .map((e) => ({ e, r: e.getBoundingClientRect() }))
          .filter(
            ({ r }) =>
              r.left >= area.x + 80 &&
              r.right <= area.x + area.width - 260 &&
              r.top >= area.y &&
              r.bottom <= area.y + area.height - 40,
          )
          .slice(0, count)
          .map(({ e }) => /^Table (.+?),/.exec(e.getAttribute("aria-label") ?? "")?.[1] ?? ""),
      { count: n, area: box },
    );
};

test.describe.configure({ mode: "serial" });

let missedTargets: string[] = [];

test.afterAll(() => {
  mkdirSync(dirname(OUTPUT), { recursive: true });
  const budgeted = metrics.filter((m) => m.pass !== null);
  // Keep other suites' entries (support/report.ts merges them into this file).
  let suites: unknown;
  try {
    suites = (JSON.parse(readFileSync(OUTPUT, "utf8")) as { suites?: unknown }).suites;
  } catch {
    suites = undefined;
  }
  writeFileSync(
    OUTPUT,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        environment: {
          platform: `${platform()} ${release()}`,
          cpu: cpus()[0]?.model ?? "unknown",
          cores: cpus().length,
          memoryGiB: Math.round(totalmem() / 2 ** 30),
          browser: `chromium ${browserVersion}`,
          ci: Boolean(process.env.CI),
        },
        fixture: `packages/contracts/fixtures/canonical-schema/v1/perf/${FIXTURE_NAME}`,
        method:
          "In-page: input event timeStamp → first animation frame after the result is visible. Worst sample must meet the budget.",
        metrics,
        counts,
        // Missed targets (reported as CI warnings in the report-only job; failures locally).
        missed: missedTargets,
        ...(suites ? { suites } : {}),
        pass:
          budgeted.every((m) => m.pass) &&
          counts.overlapsAfterAutoLayout === 0 &&
          counts.tablesRenderedAfterFit === 100,
      },
      null,
      2,
    )}\n`,
  );
});

test("SC-004 — open the 100-table model", async ({ page, browser }) => {
  browserVersion = browser.version();
  const samples: number[] = [];
  for (let run = 0; run < 3; run++) {
    await freshEditor(page);
    samples.push(await openFixture(page, `open-${run}`));
  }
  await expect(page.getByRole("banner")).not.toContainText(/unsaved changes/i);
  record(
    "open",
    "SC-004",
    "Ctrl/Cmd+O → visible tables rendered with validation status",
    3000,
    samples,
  );
});

test("SC-005 — auto-layout 100 tables without overlaps", async ({ page }) => {
  const samples: number[] = [];
  for (let run = 0; run < 3; run++) {
    await freshEditor(page);
    await openFixture(page, `open-for-layout-${run}`);
    const [first] = await visibleTableNames(page, 1);
    await node(page, first!).focus();
    await arm(page, `layout-${run}`, "dirty", "keydown");
    await page.keyboard.press("Shift+L");
    samples.push(await result(page, `layout-${run}`));
  }
  record("autoLayout", "SC-005", "Shift+L → new positions applied", 2000, samples);
  const workerMs = await page.evaluate(() =>
    performance.getEntriesByName("schemaforge:auto-layout:worker").map((e) => e.duration),
  );
  record(
    "autoLayoutWorker",
    "SC-005",
    "Of which: ELK worker round-trip (informational)",
    null,
    workerMs,
  );

  // Overlaps: save, then check every pair of tables in the saved layout. Sizes are the editor's
  // estimates (header + 24 px per column); layout spacing is ≥ 48 px, far above estimate error.
  await page.keyboard.press(`${mod}+S`);
  await expect(page.getByRole("banner")).not.toContainText(/unsaved changes/i);
  const saved = JSON.parse((await savedFiles(page))[FIXTURE_NAME]!) as {
    schema: { tables: Array<{ id: string; columns: unknown[] }> };
    layout: { tables: Record<string, { x: number; y: number }> };
  };
  const rects = saved.schema.tables.map((t) => {
    const p = saved.layout.tables[t.id]!;
    return { x: p.x, y: p.y, w: 256, h: 40 + 24 * Math.max(1, t.columns.length) + 16 };
  });
  let overlaps = 0;
  for (let i = 0; i < rects.length; i++)
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i]!;
      const b = rects[j]!;
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) overlaps++;
    }
  counts.overlapsAfterAutoLayout = overlaps;
  const xs = rects.map((r) => r.x);
  const ys = rects.map((r) => r.y);
  counts.layoutWidthPx = Math.max(...rects.map((r) => r.x + r.w)) - Math.min(...xs);
  counts.layoutHeightPx = Math.max(...rects.map((r) => r.y + r.h)) - Math.min(...ys);

  // Fit view (FR-060) after auto-layout: how many tables the 10 % minimum zoom can show.
  await canvas(page).getByRole("button", { name: "Fit view" }).click();
  await settle(page);
  await page.waitForTimeout(300);
  counts.tablesRenderedAfterFit = await canvas(page).locator("[data-table-id]").count();
});

test("SC-003 — pan, zoom, drag and select respond within 100 ms", async ({ page }) => {
  await freshEditor(page);
  await openFixture(page, "open-for-interaction");
  const [a, b] = await visibleTableNames(page, 2);
  const SAMPLES = 6; // the first is a warm-up and is discarded

  // Select: click a table → Properties shows it.
  const select: number[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    const target = i % 2 === 0 ? a! : b!;
    await arm(page, `select-${i}`, "selected", "pointerdown", target);
    await node(page, target).getByText(target, { exact: true }).click();
    select.push(await result(page, `select-${i}`));
    await settle(page);
  }
  record("select", "SC-003", "Click a table → selected in Properties", 100, select.slice(1));

  // Pan with the keyboard (Ctrl/Cmd+Arrow) from a focused table.
  await node(page, a!).focus();
  const pan: number[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    await arm(page, `pan-${i}`, "viewport", "keydown");
    await page.keyboard.press(`${mod}+${i % 2 === 0 ? "ArrowLeft" : "ArrowRight"}`);
    pan.push(await result(page, `pan-${i}`));
    await settle(page);
  }
  record("panKeyboard", "SC-003", "Ctrl/Cmd+Arrow → view moved", 100, pan.slice(1));

  // Zoom with the mouse wheel over the canvas.
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 40);
  const zoom: number[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    await arm(page, `zoom-${i}`, "viewport", "wheel");
    await page.mouse.wheel(0, i % 2 === 0 ? -200 : 200);
    zoom.push(await result(page, `zoom-${i}`));
    await page.waitForTimeout(250); // let the wheel gesture end
  }
  record("zoomWheel", "SC-003", "Mouse wheel → view zoomed", 100, zoom.slice(1));

  // Zoom with the keyboard (+ / -) on the canvas.
  await node(page, a!).focus();
  const zoomKeys: number[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    await arm(page, `zoomKey-${i}`, "viewport", "keydown");
    await page.keyboard.press(i % 2 === 0 ? "+" : "-");
    zoomKeys.push(await result(page, `zoomKey-${i}`));
    await settle(page);
  }
  record("zoomKeyboard", "SC-003", "+ / - → view zoomed", 100, zoomKeys.slice(1));

  // Fit view shows all 100 tables (informational: first full render of every node).
  await arm(page, "fitAll", "rendered", "pointerdown", FIXTURE_NAME);
  await canvas(page).getByRole("button", { name: "Fit view" }).click();
  record(
    "fitViewAllRendered",
    "SC-003",
    "Fit view → all 100 tables rendered (informational)",
    null,
    [await result(page, "fitAll")],
  );
  await canvas(page).getByRole("button", { name: "Reset zoom to 100%" }).click();
  await settle(page);

  // Drag a table by its title: each pointer move → the node follows. Re-pick a table, since the
  // zoom changes above moved the view.
  const [dragged] = await visibleTableNames(page, 1);
  const handle = node(page, dragged!).getByText(dragged!, { exact: true });
  const start = (await handle.boundingBox())!;
  let x = start.x + start.width / 2;
  const y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 8, y + 8); // pass React Flow's drag threshold
  x += 8;
  const drag: number[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    await arm(page, `drag-${i}`, "nodeMoved", "pointermove", dragged!);
    x += 24;
    await page.mouse.move(x, y + 8);
    drag.push(await result(page, `drag-${i}`));
    await settle(page);
  }
  await page.mouse.up();
  record("drag", "SC-003", "Pointer move while dragging → table follows", 100, drag.slice(1));
});

test("SC-003 — a column edit updates the canvas and validation within 500 ms", async ({ page }) => {
  await freshEditor(page);
  await openFixture(page, "open-for-edit");
  const [a] = await visibleTableNames(page, 1);
  await node(page, a!).getByText(a!, { exact: true }).click();
  const columnName = properties(page)
    .getByRole("group", { name: /^Column / })
    .nth(1)
    .getByRole("textbox", { name: "Name" });
  const original = await columnName.inputValue();
  const edits: number[] = [];
  for (let i = 0; i < 6; i++) {
    // Alternate between a reserved word ("select": warning SF-V004) and the original name.
    // (A duplicate name would be refused outright, changing nothing.)
    const next = i % 2 === 0 ? "select" : original;
    await columnName.fill(next);
    await arm(page, `edit-${i}`, "columnEdited", "keydown", a!);
    await columnName.press("Enter");
    edits.push(await result(page, `edit-${i}`));
    await settle(page);
  }
  record(
    "columnEdit",
    "SC-003",
    "Rename a column + Enter → canvas and validation status updated",
    500,
    edits.slice(1),
  );
});

test("targets are met (SC-003 – SC-005)", () => {
  const missed = metrics
    .filter((m) => m.pass === false)
    .map((m) => `${m.id}: worst ${m.worstMs} ms > ${m.budgetMs} ms`);
  if (counts.overlapsAfterAutoLayout !== 0)
    missed.push(`overlaps after auto-layout: ${counts.overlapsAfterAutoLayout}`);
  if (counts.tablesRenderedAfterFit !== 100)
    missed.push(
      `Fit view after auto-layout shows ${counts.tablesRenderedAfterFit} of 100 tables (FR-060)`,
    );
  missedTargets = missed;
  checkTargets("editor", missed);
});
