/**
 * T016, T027 (feature 007; US1 AS1 – AS6, US2, FR-001 – FR-007, FR-060, FR-061, SC-002, SC-006):
 * the SQL import, signed out, against a stubbed `POST /api/v1/import-sql` answering with what the
 * schema engine returns for the fixture (tests/e2e/fixtures/sql-import).
 *
 * - Paste flow and file flow; the unsaved-changes question; keyboard only from the palette.
 * - The report of the mixed fixture is reachable by keyboard; axe in every dialog state.
 * - Steps and time for SC-002 are logged and recorded in checklists/review.md.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { installFsAccessFake } from "./support/fsAccessFake";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const MIXED_SQL = readFileSync(
  here("../../../../packages/contracts/fixtures/sql-import/v1/unsupported/mixed.sql"),
  "utf8",
);
const MIXED = readFileSync(here("./fixtures/sql-import/mixed.result.json"), "utf8");
const COMPOSITE = readFileSync(here("./fixtures/sql-import/composite-fk.result.json"), "utf8");
const SQL_SERVER_SQL = readFileSync(
  here("../../../../packages/contracts/fixtures/sql-import/v1/dialect/sql-server.sql"),
  "utf8",
);
const SQL_SERVER = readFileSync(here("./fixtures/sql-import/sql-server.result.json"), "utf8");
// Feature 012: the realistic SSMS script and what the engine returns for it (auto-detected).
const SHOP_SQL = readFileSync(
  here("../../../../packages/contracts/fixtures/sql-import/v1/dialect/sql-server-shop.sql"),
  "utf8",
);
const SHOP = readFileSync(here("./fixtures/sql-import/sql-server-shop.result.json"), "utf8");
const mod = process.platform === "darwin" ? "Meta" : "Control";

const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const nodes = (page: Page) => canvas(page).locator("[data-table-id]");
const dialog = (page: Page) => page.getByRole("dialog", { name: "Import SQL" });
const script = (page: Page) => dialog(page).getByRole("textbox", { name: "SQL script" });
const dialectSelect = (page: Page) => dialog(page).getByRole("combobox", { name: "Dialect" });

async function stubEngine(page: Page, body: string, urls: string[] = []) {
  const requests: string[] = [];
  await page.route("**/api/v1/import-sql**", async (route) => {
    requests.push(route.request().postData() ?? "");
    urls.push(route.request().url());
    await route.fulfill({ status: 200, contentType: "application/json", body });
  });
  return requests;
}

async function openFromFileMenu(page: Page) {
  await page.getByRole("banner").getByRole("button", { name: "File menu" }).click();
  await page.getByRole("menuitem", { name: "Import SQL…" }).click();
  await expect(dialog(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await installFsAccessFake(page);
  await page.goto("/");
});

test("paste, read, review and import: a laid-out model (US1 AS1, AS5)", async ({ page }) => {
  const requests = await stubEngine(page, COMPOSITE);
  const started = Date.now();
  await openFromFileMenu(page); // 1
  await expectNoA11yViolations(page);
  await script(page).fill("CREATE TABLE order_line (…);"); // 2
  await dialog(page).getByRole("button", { name: "Read script" }).click(); // 3
  await expect(dialog(page).getByRole("heading", { name: "What will be imported" })).toBeFocused();
  await expect(dialog(page)).toContainText("Everything in the script was imported.");
  await expectNoA11yViolations(page);
  await dialog(page).getByRole("button", { name: "Import", exact: true }).click(); // 4
  await expect(dialog(page)).toBeHidden();
  await expect(nodes(page)).toHaveCount(2);
  console.log(`[ui-sql-import] SC-002: 4 steps, ${Date.now() - started} ms (automated)`);
  expect(requests).toEqual(["CREATE TABLE order_line (…);"]);
  await expect(page.getByTestId("import-announcement")).toHaveText("Imported 2 tables.");
  // A new history: nothing to undo (feature 006).
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  // Laid out: the two tables don't overlap.
  const [a, b] = await nodes(page).evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect),
  );
  expect(
    a!.x + a!.width <= b!.x ||
      b!.x + b!.width <= a!.x ||
      a!.y + a!.height <= b!.y ||
      b!.y + b!.height <= a!.y,
  ).toBe(true);
});

test("a chosen .sql file is read like pasted text (US1 AS2)", async ({ page }) => {
  const requests = await stubEngine(page, COMPOSITE);
  await openFromFileMenu(page);
  const chooser = page.waitForEvent("filechooser");
  await dialog(page).getByRole("button", { name: "Choose a .sql file…" }).click();
  await (
    await chooser
  ).setFiles({
    name: "orders.sql",
    mimeType: "text/plain",
    buffer: Buffer.from("CREATE TABLE a (id int);"),
  });
  await expect(script(page)).toHaveValue("CREATE TABLE a (id int);");
  await dialog(page).getByRole("button", { name: "Read script" }).click();
  await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
  await expect(nodes(page)).toHaveCount(2);
  expect(requests).toEqual(["CREATE TABLE a (id int);"]);
});

test("unsaved changes are asked about first (US1 AS6)", async ({ page }) => {
  await stubEngine(page, COMPOSITE);
  await page
    .getByRole("complementary", { name: "Modeling Tools" })
    .getByRole("button", { name: "Add Table" })
    .click();
  await expect(nodes(page)).toHaveCount(1);
  await openFromFileMenu(page);
  await script(page).fill("x");
  await dialog(page).getByRole("button", { name: "Read script" }).click();
  await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
  const question = page.getByRole("alertdialog");
  await expect(question).toBeVisible();
  await question
    .getByRole("button", { name: /Cancel|Keep/ })
    .first()
    .click();
  // The current model is kept, and the import dialog stays open for another choice.
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(nodes(page)).toHaveCount(1);
});

test("the report lists what isn't imported, reachable by keyboard (US2)", async ({ page }) => {
  await stubEngine(page, MIXED);
  await openFromFileMenu(page);
  await script(page).fill(MIXED_SQL);
  await dialog(page).getByRole("button", { name: "Read script" }).click();
  await expect(dialog(page).getByRole("heading", { name: "Skipped (23)" })).toBeVisible();
  await expect(dialog(page).getByRole("heading", { name: "Changed (1)" })).toBeVisible();
  await expect(dialog(page)).toContainText("Line 29:");
  await expect(dialog(page)).toContainText("`CREATE VIEW` isn't imported.");
  await expectNoA11yViolations(page);
  // Keyboard: Tab reaches Copy report, then the actions.
  for (
    let i = 0;
    i < 6 &&
    !(await dialog(page)
      .getByRole("button", { name: "Copy report" })
      .evaluate((el) => el === document.activeElement));
    i++
  ) {
    await page.keyboard.press("Tab");
  }
  await expect(dialog(page).getByRole("button", { name: "Copy report" })).toBeFocused();
  await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
  await expect(nodes(page)).toHaveCount(2);
});

test("keyboard only: from the palette to the canvas (FR-061)", async ({ page }) => {
  await stubEngine(page, COMPOSITE);
  await canvas(page).focus();
  await page.keyboard.press(`${mod}+K`);
  await page.keyboard.type("Import SQL");
  await page.keyboard.press("Enter");
  await expect(script(page)).toBeFocused();
  await page.keyboard.type("CREATE TABLE a (id int);");
  await page.keyboard.press("Tab"); // the dialect (feature 012)
  await expect(dialectSelect(page)).toBeFocused();
  await page.keyboard.press("Tab"); // the file chooser button
  await page.keyboard.press("Tab"); // Cancel
  await page.keyboard.press("Tab"); // Read script
  await expect(dialog(page).getByRole("button", { name: "Read script" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByRole("heading", { name: "What will be imported" })).toBeFocused();
  for (
    let i = 0;
    i < 8 &&
    !(await dialog(page)
      .getByRole("button", { name: "Import", exact: true })
      .evaluate((el) => el === document.activeElement));
    i++
  ) {
    await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Enter");
  await expect(nodes(page)).toHaveCount(2);
});

test("PostgreSQL chosen for a SQL Server script: it says so, lists every statement, imports nothing", async ({
  page,
}) => {
  const urls: string[] = [];
  await stubEngine(page, SQL_SERVER, urls);
  await openFromFileMenu(page);
  await script(page).fill(SQL_SERVER_SQL);
  await dialectSelect(page).selectOption("postgresql");
  await dialog(page).getByRole("button", { name: "Read script" }).click();
  await expect(dialog(page).getByRole("heading", { name: "What will be imported" })).toBeFocused();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "This looks like SQL Server (T-SQL). SchemaForge imports PostgreSQL scripts.",
  );
  // Every CREATE TABLE is listed as skipped, with its line.
  await expect(dialog(page)).toContainText("`CREATE TABLE [dbo].[Answer]` isn't imported");
  await expect(dialog(page)).toContainText("`CREATE TABLE [dbo].[Question]` isn't imported");
  // Import is disabled and says why; nothing is created.
  const importButton = dialog(page).getByRole("button", { name: /^Import/ });
  await expect(importButton).toHaveAttribute("aria-disabled", "true");
  await expect(importButton).toHaveAccessibleDescription(
    "Nothing would be imported: the script has no table SchemaForge can read.",
  );
  await importButton.dispatchEvent("click");
  await expect(dialog(page)).toBeVisible();
  await expect(nodes(page)).toHaveCount(0);
  expect(new URL(urls[0]!).searchParams.get("dialect")).toBe("postgresql");
  await expectNoA11yViolations(page);
});

test("a SQL Server script is detected and imported, with every skipped line reported (feature 012)", async ({
  page,
}) => {
  const urls: string[] = [];
  const requests = await stubEngine(page, SHOP, urls);
  await openFromFileMenu(page);
  await expect(dialectSelect(page)).toHaveValue("auto");
  await script(page).fill(SHOP_SQL);
  await dialog(page).getByRole("button", { name: "Read script" }).click();
  await expect(dialog(page).getByRole("heading", { name: "What will be imported" })).toBeFocused();
  expect(new URL(urls[0]!).searchParams.get("dialect")).toBe("auto");
  expect(requests[0]).toBe(SHOP_SQL);
  await expect(dialog(page).getByTestId("import-read-as")).toHaveText("Read as SQL Server (T-SQL)");
  await expect(dialog(page).getByRole("alert")).toHaveCount(0);
  await expect(dialog(page).getByRole("definition").first()).toHaveText("5"); // Tables
  await expect(dialog(page)).toContainText("`USE [Shop]` isn't imported.");
  await expect(dialog(page)).toContainText(
    "`CREATE PROCEDURE [dbo].[GetCustomerOrders]` isn't imported.",
  );
  await expect(dialog(page)).toContainText(
    "`ALTER TABLE [dbo].[Order] CHECK CONSTRAINT [FK_Order_Customer]` isn't imported.",
  );
  await expectNoA11yViolations(page);
  await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog(page)).toBeHidden();
  // The canvas renders only the tables in view; the model has all five (two naming warnings:
  // "Order" is a reserved word, "Order Line" needs quoting).
  await expect(nodes(page).first()).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Validation: 0 errors, 2 warnings" }),
  ).toBeVisible();
});
