/**
 * Feature 008 e2e helpers: open a model, run "Export image", read the downloaded file, check the
 * SVG profile in the page and read PNG pixels (decoded in the page, without any CSP change).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Download, type Page } from "@playwright/test";
import { SVG_ATTRIBUTES, SVG_ELEMENTS } from "../../unit/export/svgProfile";
import { installFsAccessFake, stageFile } from "./fsAccessFake";

const FIXTURES = join(
  import.meta.dirname,
  "../../../../../packages/contracts/fixtures/canonical-schema/v1",
);

export type ModelJson = {
  schema: {
    tables: Array<{ id: string; name: string; columns: Array<{ name: string }> }>;
    foreignKeys: unknown[];
  };
  layout: { tables: Record<string, { x: number; y: number }> };
};

export function fixtureJson(name: string, dir = "valid"): ModelJson {
  return JSON.parse(readFileSync(join(FIXTURES, dir, name), "utf8")) as ModelJson;
}

/** Records CSP violations and every network request from page start (FR-030, FR-050). */
export async function startEditor(page: Page): Promise<void> {
  await installFsAccessFake(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      w.__csp.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Schema canvas" })).toBeVisible();
}

export const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);

/** Opens `model` as the local file `fileName` (Ctrl+O through the file-picker fake). */
export async function openModel(
  page: Page,
  fileName: string,
  model: ModelJson,
  { expectTables = true } = {},
): Promise<void> {
  await stageFile(page, fileName, JSON.stringify(model));
  await page.keyboard.press("Control+O");
  if (expectTables) await expect(page.locator("[data-table-id]").first()).toBeVisible();
  else
    await expect(page.getByRole("banner")).toContainText(
      fileName.replace(/\.schemaforge\.json$/, ""),
    );
}

export const exportDialog = (page: Page) => page.getByRole("dialog", { name: "Export image" });

/** Opens the dialog with Ctrl+Alt+E and sets the options by their visible labels. */
export async function chooseOptions(
  page: Page,
  options: {
    format?: "SVG" | "PNG";
    area?: "Whole diagram" | "Current view";
    scale?: "1x" | "2x";
    background?: "White" | "Transparent";
  },
): Promise<void> {
  if (!(await exportDialog(page).isVisible())) await page.keyboard.press("Control+Alt+E");
  const dialog = exportDialog(page);
  await expect(dialog).toBeVisible();
  for (const label of [options.format, options.area, options.scale, options.background]) {
    if (label) await dialog.getByRole("radio", { name: new RegExp(`^${label}\\b`) }).check();
  }
}

/** Clicks Export and returns the download with its bytes. */
export async function runExport(page: Page): Promise<{ download: Download; bytes: Buffer }> {
  const pending = page.waitForEvent("download");
  await exportDialog(page).getByRole("button", { name: "Export" }).click();
  const download = await pending;
  // A successful export closes the dialog; wait for it, so the next shortcut opens a new one.
  await expect(exportDialog(page)).toBeHidden();
  const path = await download.path();
  return { download, bytes: readFileSync(path) };
}

/** Parses an SVG in the page; returns texts, edges, profile violations and the root's attributes. */
export function inspectSvg(page: Page, svg: string) {
  return page.evaluate(
    ({ svg, elements, attributes }) => {
      const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
      const allowedElements = new Set(elements);
      const allowedAttributes = new Set(attributes);
      const problems: string[] = [];
      for (const el of doc.getElementsByTagName("*")) {
        if (!allowedElements.has(el.localName)) problems.push(`element ${el.localName}`);
        for (const a of el.attributes) {
          if (!allowedAttributes.has(a.name)) problems.push(`${el.localName}@${a.name}`);
        }
      }
      const root = doc.documentElement;
      return {
        parseError: doc.getElementsByTagName("parsererror").length > 0,
        problems,
        title: doc.querySelector("title")?.textContent ?? null,
        texts: [...doc.querySelectorAll("text")].map((t) => t.textContent ?? ""),
        edges: [...doc.querySelectorAll("path[marker-end]")].map((p) => ({
          d: p.getAttribute("d"),
          start: p.getAttribute("marker-start"),
          end: p.getAttribute("marker-end"),
        })),
        cards: [...doc.querySelectorAll("svg > g:last-of-type > g > rect:first-child")].map(
          (r) => ({
            x: Number(r.getAttribute("x")),
            y: Number(r.getAttribute("y")),
            width: Number(r.getAttribute("width")),
            height: Number(r.getAttribute("height")),
            stroke: r.getAttribute("stroke"),
          }),
        ),
        width: Number(root.getAttribute("width")),
        height: Number(root.getAttribute("height")),
        viewBox: root.getAttribute("viewBox"),
      };
    },
    { svg, elements: [...SVG_ELEMENTS], attributes: [...SVG_ATTRIBUTES] },
  );
}

/** PNG width and height from the IHDR chunk. */
export function pngDimensions(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** RGBA of the given pixels, decoded in the page (createImageBitmap needs no CSP source). */
export function pngPixels(page: Page, bytes: Buffer, points: Array<[number, number]>) {
  return page.evaluate(
    async ({ base64, points }) => {
      const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([data], { type: "image/png" }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      return points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
    },
    { base64: bytes.toString("base64"), points },
  );
}

/** The rendered canvas: viewport transform, visible tables and edge paths (model coordinates). */
export function canvasState(page: Page) {
  return page.evaluate(() => {
    const vp = document.querySelector<HTMLElement>(".react-flow__viewport")!;
    const m = new DOMMatrix(getComputedStyle(vp).transform);
    const origin = vp.getBoundingClientRect();
    const cards = [...document.querySelectorAll<HTMLElement>("[data-table-id]")].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        x: (r.x - origin.x) / m.a,
        y: (r.y - origin.y) / m.a,
        width: r.width / m.a,
        height: r.height / m.a,
      };
    });
    const edges = [...document.querySelectorAll(".react-flow__edge-path")].map((p) =>
      p.getAttribute("d"),
    );
    return { zoom: m.a, cards, edges };
  });
}
