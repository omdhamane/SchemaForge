/**
 * T007 (feature 011; US2 AS1 – AS5; FR-010 – FR-016, FR-020): sample rows by keyboard: parents and
 * children filled, the model stays valid, the same seed gives the same rows after undo, an
 * impossible request is refused; axe.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { cspViolations, fixtureJson, openModel, startEditor } from "./support/imageExport";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Generate sample rows" });
const count = (page: Page, table: string) => dialog(page).getByRole("spinbutton", { name: table });

async function openGenerate(page: Page) {
  await page.keyboard.press("Control+K");
  await page.keyboard.type("Generate sample rows");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await startEditor(page);
});

test("US2 — parents first, still valid, deterministic for a seed (keyboard)", async ({ page }) => {
  await openModel(page, "shop.schemaforge.json", fixtureJson("data-basic.json"));
  await openGenerate(page);
  await expectNoA11yViolations(page);
  for (const [table, n] of [
    ["customer", "5"],
    ["purchase", "8"],
    ["value_kinds", "0"],
  ] as const) {
    await count(page, table).fill(n);
  }
  await dialog(page).getByRole("textbox", { name: /Seed/ }).fill("42");
  await dialog(page).getByRole("button", { name: "Generate" }).press("Enter");
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByTestId("data-announcement")).toHaveText("Generated 13 rows in 2 tables.");
  // Every generated value passes the data checks: the model is still valid (AS2).
  await expect(
    page
      .getByRole("banner")
      .getByRole("status")
      .filter({ hasText: /Valid|error/ })
      .first(),
  ).toHaveText("Valid");

  // Open purchase's rows and remember a generated value.
  const purchase = page.locator("[data-table-id]").filter({
    has: page.getByRole("button", { name: "Actions for table purchase" }),
  });
  await purchase.getByRole("button", { name: "Actions for table purchase" }).click();
  await page.getByRole("menuitem", { name: "Edit data…" }).click();
  const grid = page.getByRole("grid", { name: "Rows of purchase" });
  await expect(page.getByTestId("data-row-count")).toContainText("10 of 1,000 rows");
  const before = (await grid.getByRole("row").nth(3).textContent()) ?? "";

  // Undo, then the same seed again: the same rows (AS4).
  await grid.getByRole("gridcell").first().click();
  await page.keyboard.press("Control+Z");
  await expect(page.getByTestId("data-row-count")).toContainText("2 of 1,000 rows");
  await page.keyboard.press("Escape");
  await openGenerate(page);
  await count(page, "customer").fill("5");
  await count(page, "purchase").fill("8");
  await count(page, "value_kinds").fill("0");
  await dialog(page).getByRole("textbox", { name: /Seed/ }).fill("42");
  await dialog(page).getByRole("button", { name: "Generate" }).click();
  await purchase.getByRole("button", { name: "Actions for table purchase" }).click();
  await page.getByRole("menuitem", { name: "Edit data…" }).click();
  await expect(
    page.getByRole("grid", { name: "Rows of purchase" }).getByRole("row").nth(3),
  ).toHaveText(before);
  expect(await cspViolations(page)).toEqual([]);
});

test("US2 AS5 — a child without parent rows is refused and nothing changes", async ({ page }) => {
  const model = fixtureJson("data-basic.json") as ReturnType<typeof fixtureJson> & {
    data?: unknown;
  };
  delete model.data;
  await openModel(page, "empty.schemaforge.json", model);
  await openGenerate(page);
  await count(page, "customer").fill("0");
  await count(page, "purchase").fill("3");
  await count(page, "value_kinds").fill("0");
  await dialog(page).getByRole("button", { name: "Generate" }).click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "purchase needs rows in customer first (generate some there too).",
  );
  await expect(dialog(page)).toBeVisible();
});
