/**
 * US-1 "Generate, preview, copy and download SQL" (feature 003, T056; FR-001 – FR-003, SC-001).
 * Tagged @services: runs against the real engine and gateway (playwright.services.config.ts).
 */
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { golden, header, openFixture, sqlDialog, sqlText } from "./support/sqlExport";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });

test.describe("@services generate SQL", () => {
  test("the preview equals the golden script for junction-table (header button)", async ({
    page,
  }) => {
    await openFixture(page, "valid", "junction-table");
    const started = Date.now();
    await header(page).getByRole("button", { name: "Generate SQL" }).click();
    await expect(sqlText(page)).toHaveValue(golden("valid", "junction-table"));
    // Generous bound for a cold CI machine; SC-001's 300 ms is measured by the perf run.
    expect(Date.now() - started).toBeLessThan(5000);
    await expect(sqlText(page)).toBeFocused();
  });

  test("runs from the command palette and from Ctrl+Alt+G", async ({ page }) => {
    await openFixture(page, "valid", "minimal");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox").fill("Generate SQL");
    await page.keyboard.press("Enter");
    await expect(sqlText(page)).toHaveValue(golden("valid", "minimal"));
    await page.keyboard.press("Escape");
    await expect(sqlDialog(page)).toBeHidden();

    await page.keyboard.press("Control+Alt+g");
    await expect(sqlText(page)).toHaveValue(golden("valid", "minimal"));
  });

  test("Copy puts exactly the script on the clipboard", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openFixture(page, "valid", "junction-table");
    await header(page).getByRole("button", { name: "Generate SQL" }).click();
    // Record exactly what the editor hands to the Clipboard API.
    await page.evaluate(() => {
      const original = navigator.clipboard.writeText.bind(navigator.clipboard);
      const w = window as unknown as { __copied?: string };
      navigator.clipboard.writeText = async (text: string) => {
        w.__copied = text;
        return original(text);
      };
    });
    await sqlDialog(page).getByRole("button", { name: "Copy" }).click();
    await expect(sqlDialog(page).getByText("SQL copied")).toBeVisible();
    const copied = await page.evaluate(() => (window as unknown as { __copied?: string }).__copied);
    expect(copied).toBe(golden("valid", "junction-table"));
    // Reading back goes through the OS clipboard; Windows stores text with CRLF line endings.
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    const readBack = process.platform === "win32" ? clipboard.replace(/\r\n/g, "\n") : clipboard;
    expect(readBack).toBe(golden("valid", "junction-table"));
  });

  test("Download saves <model>.sql with the same bytes", async ({ page }) => {
    await openFixture(page, "valid", "junction-table");
    await header(page).getByRole("button", { name: "Generate SQL" }).click();
    await expect(sqlText(page)).toHaveValue(golden("valid", "junction-table"));
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      sqlDialog(page).getByRole("button", { name: "Download" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("junction-table.sql");
    const bytes = readFileSync(await download.path());
    expect(bytes.equals(Buffer.from(golden("valid", "junction-table"), "utf8"))).toBe(true);
  });

  test("includes unsaved changes", async ({ page }) => {
    await openFixture(page, "valid", "minimal");
    await tools(page).getByRole("button", { name: "Table" }).click();
    const tableName = properties(page).getByRole("textbox", { name: "Table name" });
    await tableName.fill("added_later");
    await tableName.press("Enter");
    await expect(header(page).getByText("Unsaved changes")).toBeVisible();
    await header(page).getByRole("button", { name: "Generate SQL" }).click();
    await expect(sqlText(page)).toHaveValue(/\nCREATE TABLE added_later \(\);\n/);
  });

  test("cyclic foreign keys are added with ALTER TABLE at the end", async ({ page }) => {
    await openFixture(page, "valid", "cycle-two-tables");
    await header(page).getByRole("button", { name: "Generate SQL" }).click();
    await expect(sqlText(page)).toHaveValue(golden("valid", "cycle-two-tables"));
    const sql = await sqlText(page).inputValue();
    expect(
      sql
        .trimEnd()
        .split("\n\n")
        .slice(-3, -1)
        .every((s) => s.startsWith("ALTER TABLE")),
    ).toBe(true);
  });
});
