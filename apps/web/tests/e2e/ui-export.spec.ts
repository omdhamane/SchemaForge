/**
 * T018, T026 (feature 008; US1 AS1 – AS4, US4 AS1 – AS4; FR-001 – FR-004, FR-010 – FR-015,
 * FR-020, FR-023, FR-030, FR-031, FR-040 – FR-042, FR-050; SC-002, SC-004 – SC-006): SVG of the
 * whole diagram, the keyboard and palette, file names, under the production CSP.
 */
import { expect, test } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import {
  canvasState,
  chooseOptions,
  cspViolations,
  exportDialog,
  fixtureJson,
  inspectSvg,
  openModel,
  runExport,
  startEditor,
} from "./support/imageExport";

test.beforeEach(async ({ page }) => {
  await startEditor(page);
});

test("US1 — the whole diagram as SVG, off-screen tables included, as on the canvas", async ({
  page,
}) => {
  const model = fixtureJson("junction-table.json");
  // One table far off-screen (the canvas doesn't render it).
  const far = model.schema.tables[0]!;
  model.layout.tables[far.id] = { x: 6000, y: 4000 };
  await openModel(page, "shop.schemaforge.json", model);
  // The rendered canvas before anything is selected (a selected card has a 2 px border).
  const canvas = await canvasState(page);
  // A selected table: the export still shows the neutral state (AS3).
  await page.locator("[data-table-id]").first().click();

  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await chooseOptions(page, { format: "SVG", area: "Whole diagram" });
  await expect(exportDialog(page).getByTestId("export-summary")).toContainText("shop.svg");
  const { download, bytes } = await runExport(page);
  expect(download.suggestedFilename()).toBe("shop.svg");
  expect(requests.filter((url) => !url.startsWith("blob:"))).toEqual([]); // FR-050

  const svg = await inspectSvg(page, bytes.toString("utf8"));
  expect(svg.parseError).toBe(false);
  expect(svg.problems).toEqual([]); // SC-004
  expect(svg.title).toBe("shop — SchemaForge diagram");
  for (const table of model.schema.tables) {
    expect(svg.texts).toContain(table.name);
    for (const column of table.columns) expect(svg.texts).toContain(column.name);
  }
  expect(svg.texts).toEqual(expect.arrayContaining(["PK", "FK", "NN"]));
  expect(svg.edges).toHaveLength(model.schema.foreignKeys.length);
  expect(svg.cards).toHaveLength(model.schema.tables.length);
  // No selection: every card has the plain card border (AS3).
  expect(new Set(svg.cards.map((c) => c.stroke))).toEqual(new Set(["#E0E5EC"]));
  const text = bytes.toString("utf8");
  expect(text).not.toMatch(/tbl_|col_|<!--|style=|class=|foreignObject|<image|<use|data:/);

  // Geometry matches the canvas: rendered cards and edge paths (SC-002).
  for (const card of canvas.cards) {
    const exported = svg.cards.find(
      (c) => Math.abs(c.x - 0.5 - card.x) < 1 && Math.abs(c.y - 0.5 - card.y) < 1,
    );
    expect(exported, JSON.stringify(card)).toBeDefined();
    expect(Math.abs(exported!.width + 1 - card.width)).toBeLessThan(1.5);
    expect(Math.abs(exported!.height + 1 - card.height)).toBeLessThan(1.5);
  }
  const exportedPaths = svg.edges.map((e) => e.d);
  for (const d of canvas.edges) expect(exportedPaths).toContain(d);

  expect(await cspViolations(page)).toEqual([]); // SC-005
});

test("US1 AS4 — an empty model has nothing to export", async ({ page }) => {
  await page.keyboard.press("Control+Alt+E");
  const dialog = exportDialog(page);
  await expect(dialog).toContainText("There is nothing to export yet");
  await expect(dialog.getByRole("button", { name: "Export" })).toHaveCount(0);
  await expect(page.locator(":focus")).toHaveText("Close");
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("US4 — keyboard only: shortcut, options, Escape, palette, announcement", async ({ page }) => {
  await openModel(page, "shop.schemaforge.json", fixtureJson("composite-fk.json"));
  await page.locator("[data-table-id]").first().focus();

  // Ctrl+Alt+E opens it with focus on the first option (AS1).
  await page.keyboard.press("Control+Alt+E");
  const dialog = exportDialog(page);
  await expect(dialog.getByRole("radio", { name: /^SVG/ })).toBeFocused();
  await expectNoA11yViolations(page);

  // Arrow keys within a group, Tab between groups (AS2).
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { name: /^PNG/ })).toBeChecked();
  await expect(dialog.getByRole("radio", { name: "2x" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("radio", { name: "Whole diagram" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { name: "2x" })).toBeChecked();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { name: "Transparent" })).toBeChecked();
  await expect(dialog.getByTestId("export-summary")).toContainText("shop.png");
  await expectNoA11yViolations(page);

  // Escape closes and focus returns to the table (AS2).
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("[data-table-id]").first()).toBeFocused();

  // The palette runs the same command; the options were remembered (FR-003).
  await page.keyboard.press("Control+K");
  await page.keyboard.type("Export image");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("radio", { name: /^PNG/ })).toBeChecked();
  await expect(dialog.getByRole("radio", { name: "2x" })).toBeChecked();
  await dialog.getByRole("radio", { name: /^SVG/ }).check();
  const pending = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export" }).focus();
  await page.keyboard.press("Enter");
  expect((await pending).suggestedFilename()).toBe("shop.svg");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("export-announcement")).toHaveText(
    "Exported shop.svg (SVG, whole diagram).",
  );
  expect(await cspViolations(page)).toEqual([]);
});

test("US4 AS3 — a model that was never saved is exported as untitled", async ({ page }) => {
  await page
    .getByRole("complementary", { name: "Modeling Tools" })
    .getByRole("button", { name: "Add Table" })
    .click();
  await chooseOptions(page, { format: "PNG", scale: "1x" });
  const { download } = await runExport(page);
  expect(download.suggestedFilename()).toBe("untitled.png");
});

test("FR-001 — Export image… is in the File menu and the shortcuts help", async ({ page }) => {
  await page.getByRole("banner").getByRole("button", { name: "File menu" }).click();
  await page.getByRole("menuitem", { name: "Export image…" }).click();
  await expect(exportDialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("banner").getByRole("button", { name: "Keyboard shortcuts" }).click();
  await expect(page.getByRole("dialog", { name: /shortcuts/i })).toContainText("Export image");
});
