/**
 * T023, T025 (feature 008; US2 AS1 – AS4, US3 AS1 – AS3; FR-016, FR-021, FR-022; SC-003, SC-005):
 * PNG scale, background and limits, and the current view, under the production CSP.
 */
import { expect, test, type Page } from "@playwright/test";
import {
  canvasState,
  chooseOptions,
  cspViolations,
  exportDialog,
  fixtureJson,
  inspectSvg,
  openModel,
  pngDimensions,
  pngPixels,
  runExport,
  startEditor,
} from "./support/imageExport";

test.beforeEach(async ({ page }) => {
  await startEditor(page);
});

test("US2 — PNG 1x is the diagram's size, 2x twice it; white or transparent background", async ({
  page,
}) => {
  await openModel(page, "shop.schemaforge.json", fixtureJson("junction-table.json"));
  await chooseOptions(page, { format: "SVG", area: "Whole diagram" });
  const svg = await inspectSvg(page, (await runExport(page)).bytes.toString("utf8"));

  await chooseOptions(page, {
    format: "PNG",
    area: "Whole diagram",
    scale: "1x",
    background: "White",
  });
  const one = await runExport(page);
  expect(one.download.suggestedFilename()).toBe("shop.png");
  const size1 = pngDimensions(one.bytes);
  expect(size1).toEqual({ width: Math.ceil(svg.width), height: Math.ceil(svg.height) });
  // A pixel in the first card's header, from its place in the SVG, and a corner pixel.
  const [vx, vy] = svg.viewBox!.split(" ").map(Number);
  const hx = Math.round(svg.cards[0]!.x - vx! + 40);
  const hy = Math.round(svg.cards[0]!.y - vy! + 10);
  const [corner, header] = await pngPixels(page, one.bytes, [
    [2, 2],
    [hx, hy],
  ]);
  expect(corner).toEqual([255, 255, 255, 255]);
  expect(header).toEqual([6, 35, 75, 255]); // navy header

  await chooseOptions(page, { scale: "2x", background: "Transparent" });
  const two = await runExport(page);
  expect(pngDimensions(two.bytes)).toEqual({ width: size1.width * 2, height: size1.height * 2 });
  const [clear, card] = await pngPixels(page, two.bytes, [
    [4, 4],
    [hx * 2, hy * 2],
  ]);
  expect(clear![3]).toBe(0);
  expect(card).toEqual([6, 35, 75, 255]);
  expect(await cspViolations(page)).toEqual([]);
});

test("US2 AS4 — a PNG past the size limit is refused, nothing is downloaded", async ({ page }) => {
  const model = fixtureJson("junction-table.json");
  const last = model.schema.tables.at(-1)!;
  model.layout.tables[last.id] = { x: 9000, y: 64 };
  await openModel(page, "wide.schemaforge.json", model);
  await chooseOptions(page, { format: "PNG", area: "Whole diagram", scale: "2x" });
  const dialog = exportDialog(page);
  await expect(dialog.getByRole("alert")).toContainText("more than browsers can draw");
  const button = dialog.getByRole("button", { name: "Export" });
  await expect(button).toHaveAttribute("aria-disabled", "true");
  let downloaded = false;
  page.on("download", () => (downloaded = true));
  // aria-disabled keeps it focusable; a click does nothing.
  await button.dispatchEvent("click");
  await page.waitForTimeout(500);
  expect(downloaded).toBe(false);
  await expect(dialog).toBeVisible();
  // 1x fits.
  await dialog.getByRole("radio", { name: "1x" }).check();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

/** Hides what the export leaves out (CSSOM, so the CSP needs no change) and clears selection. */
async function neutralCanvas(page: Page) {
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement | SVGElement>(
      ".react-flow__panel, .react-flow__minimap, .react-flow__attribution, .react-flow__background, .react-flow__handle, [aria-label^='Actions for table']",
    )) {
      el.style.visibility = "hidden";
    }
    (document.activeElement as HTMLElement | null)?.blur();
  });
}

test("US3 — the current view at screen size, matching the canvas (SC-003)", async ({ page }) => {
  await openModel(page, "shop.schemaforge.json", fixtureJson("junction-table.json"));
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(400);
  const zoom = (await canvasState(page)).zoom;
  expect(zoom).toBeGreaterThan(1);

  await chooseOptions(page, {
    format: "PNG",
    area: "Current view",
    scale: "1x",
    background: "Transparent",
  });
  const flow = page.locator(".react-flow");
  const box = await flow.evaluate((el) => ({ width: el.clientWidth, height: el.clientHeight }));
  const { bytes } = await runExport(page);
  expect(pngDimensions(bytes)).toEqual(box);

  // Compare with the canvas: the export over the canvas's background color vs a screenshot.
  await neutralCanvas(page);
  const shot = await flow.screenshot({ animations: "disabled" });
  const diff = await page.evaluate(
    async ({ exported, screenshot }) => {
      const decode = async (b64: string) => {
        const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([data], { type: "image/png" }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d")!;
        return { ctx, bitmap, canvas };
      };
      const a = await decode(screenshot);
      a.ctx.drawImage(a.bitmap, 0, 0);
      const b = await decode(exported);
      const background = getComputedStyle(document.querySelector(".react-flow")!).backgroundColor;
      b.ctx.fillStyle = background;
      b.ctx.fillRect(0, 0, b.canvas.width, b.canvas.height);
      b.ctx.drawImage(b.bitmap, 0, 0);
      const w = Math.min(a.canvas.width, b.canvas.width);
      const h = Math.min(a.canvas.height, b.canvas.height);
      const pa = a.ctx.getImageData(0, 0, w, h).data;
      const pb = b.ctx.getImageData(0, 0, w, h).data;
      let different = 0;
      for (let i = 0; i < pa.length; i += 4) {
        const d = Math.max(
          Math.abs(pa[i]! - pb[i]!),
          Math.abs(pa[i + 1]! - pb[i + 1]!),
          Math.abs(pa[i + 2]! - pb[i + 2]!),
        );
        if (d > 48) different++;
      }
      return different / (w * h);
    },
    { exported: bytes.toString("base64"), screenshot: shot.toString("base64") },
  );
  expect(diff).toBeLessThanOrEqual(0.02);
  expect(await cspViolations(page)).toEqual([]);
});

test("US3 AS2, AS3 — an SVG of the view holds only visible tables; an empty view says so", async ({
  page,
}) => {
  const model = fixtureJson("junction-table.json");
  const far = model.schema.tables[0]!;
  model.layout.tables[far.id] = { x: 6000, y: 4000 };
  await openModel(page, "shop.schemaforge.json", model);
  await chooseOptions(page, { format: "SVG", area: "Current view" });
  const svg = await inspectSvg(page, (await runExport(page)).bytes.toString("utf8"));
  expect(svg.texts).not.toContain(far.name);
  expect(svg.cards).toHaveLength(model.schema.tables.length - 1);
  const box = await page
    .locator(".react-flow")
    .evaluate((el) => ({ width: el.clientWidth, height: el.clientHeight }));
  expect({ width: svg.width, height: svg.height }).toEqual(box);

  // A saved viewport far from every table: the view is empty, the export still works (AS3).
  await page.keyboard.press("Escape");
  const away = fixtureJson("junction-table.json") as ReturnType<typeof fixtureJson> & {
    layout: { viewport: { x: number; y: number; zoomPercent: number } };
  };
  away.layout.viewport = { x: -20000, y: -20000, zoomPercent: 100 };
  await openModel(page, "away.schemaforge.json", away, { expectTables: false });
  await chooseOptions(page, { format: "SVG", area: "Current view" });
  await expect(exportDialog(page).getByText("The current view holds no table.")).toBeVisible();
  const empty = await inspectSvg(page, (await runExport(page)).bytes.toString("utf8"));
  expect(empty.cards).toHaveLength(0);
});
