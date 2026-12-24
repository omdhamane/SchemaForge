/**
 * T005 (feature 011; US1 AS1 – AS6; FR-001 – FR-005, FR-020): CSV import into a table: delimiter
 * detection, header matching, per-cell problems in the preview, append and undo, refusals; axe and
 * the CSP listener.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { cspViolations, fixtureJson, openModel, startEditor } from "./support/imageExport";

const grid = (page: Page) => page.getByRole("dialog", { name: "Data of customer" });
const csvDialog = (page: Page) => page.getByRole("dialog", { name: "Import CSV into customer" });

async function openCustomerGrid(page: Page) {
  await page
    .locator("[data-table-id]")
    .filter({ has: page.getByRole("button", { name: "Actions for table customer" }) })
    .getByRole("button", { name: "Actions for table customer" })
    .click();
  await page.getByRole("menuitem", { name: "Edit data…" }).click();
  await expect(grid(page)).toBeVisible();
}

async function chooseFile(page: Page, name: string, content: Buffer) {
  await csvDialog(page)
    .locator('input[type="file"]')
    .setInputFiles({ name, mimeType: "text/csv", buffer: content });
}

test.beforeEach(async ({ page }) => {
  await startEditor(page);
  await openModel(page, "shop.schemaforge.json", fixtureJson("data-basic.json"));
  await openCustomerGrid(page);
});

test("US1 — a semicolon CSV with a BOM: matched headers, a marked problem, append and undo", async ({
  page,
}) => {
  await grid(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Import CSV…" }).click();
  await expect(csvDialog(page)).toBeVisible();
  const csv =
    '﻿ID;Name;e-mail\r\n10;"Smith; John";js@example.com\r\n11;Ann;\r\nx;Bob;b@example.com\r\n';
  await chooseFile(page, "people.csv", Buffer.from(csv, "utf8"));

  // Delimiter detected; headers matched by normalized name (AS1).
  await expect(csvDialog(page).getByRole("combobox", { name: "Delimiter" })).toHaveValue(";");
  await expect(csvDialog(page).getByRole("combobox", { name: "id" })).toHaveValue("0");
  await expect(csvDialog(page).getByRole("combobox", { name: "name" })).toHaveValue("1");
  await expect(csvDialog(page).getByRole("combobox", { name: "email" })).toHaveValue("2");

  // The preview marks the invalid id (AS3); quoted delimiter and empty field read correctly (AS6).
  await expect(page.getByTestId("csv-summary")).toContainText("3 rows · 1 problem");
  const preview = csvDialog(page).getByRole("table", { name: /Preview of the rows/ });
  await expect(preview).toContainText("Smith; John");
  await expect(preview.locator('[data-problem="true"]')).toHaveCount(1);
  await expect(preview.locator('[data-problem="true"]')).toContainText("Not a valid integer.");
  await expectNoA11yViolations(page);

  // Changing a mapping updates the preview (AS2).
  await csvDialog(page)
    .getByRole("combobox", { name: "email" })
    .selectOption({ label: "Don't import" });
  await expect(preview.getByRole("row").nth(1)).toContainText("default");
  await csvDialog(page).getByRole("combobox", { name: "email" }).selectOption({ label: "e-mail" });

  // Append (default), one undo step (AS4).
  await csvDialog(page).getByRole("button", { name: "Import with 1 problem" }).click();
  await expect(csvDialog(page)).toBeHidden();
  await expect(page.getByTestId("data-row-count")).toContainText("6 of 1,000 rows");
  await expect(page.getByTestId("data-announcement")).toHaveText(
    "Imported 3 rows from people.csv.",
  );
  await grid(page).getByRole("gridcell").nth(1).click();
  await page.keyboard.press("Control+Z");
  await expect(page.getByTestId("data-row-count")).toContainText("3 of 1,000 rows");
  expect(await cspViolations(page)).toEqual([]);
});

test("US1 AS4 — Replace swaps the table's rows", async ({ page }) => {
  await grid(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Import CSV…" }).click();
  await chooseFile(page, "two.csv", Buffer.from("id,name\n20,Zed\n21,Yan\n", "utf8"));
  await csvDialog(page).getByRole("radio", { name: "Replace the table's rows" }).check();
  await csvDialog(page).getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByTestId("data-row-count")).toContainText("2 of 1,000 rows");
});

test("US1 AS5 — invalid UTF-8 and a file without data rows over the limit are refused", async ({
  page,
}) => {
  await grid(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Import CSV…" }).click();
  await chooseFile(page, "bad.csv", Buffer.from([0x69, 0x64, 0x0a, 0xff, 0xfe]));
  await expect(csvDialog(page).getByRole("alert")).toHaveText("The file isn't valid UTF-8 text.");
  await chooseFile(page, "big.csv", Buffer.from(`id\n${"1\n".repeat(1001)}`, "utf8"));
  await expect(csvDialog(page).getByRole("alert")).toContainText("at most 1,000 can be imported");
  await expect(csvDialog(page).getByRole("button", { name: "Import", exact: true })).toBeDisabled();
});
