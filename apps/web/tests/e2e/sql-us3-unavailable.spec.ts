/**
 * US-3 "The editor keeps working when SQL export is unavailable" (feature 003, T067; FR-005,
 * SC-005).
 *
 * - Untagged: runs in the preview-based e2e job, where no gateway runs, so Vite's /api proxy
 *   answers 502.
 * - @services: stops the real engine mid-session and starts it again (engineLauncher.mjs).
 */
import { expect, test, type Page } from "@playwright/test";
import { installFsAccessFake, savedFiles } from "./support/fsAccessFake";
import { header, openFixture, sqlDialog, sqlText } from "./support/sqlExport";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const unavailable = (page: Page) =>
  sqlDialog(page).getByText("SQL export is temporarily unavailable.");
const CONTROL = `http://127.0.0.1:${process.env.SF_ENGINE_CONTROL_PORT ?? 8289}`;

async function addTable(page: Page, name: string) {
  await tools(page).getByRole("button", { name: "Table" }).click();
  const tableName = properties(page).getByRole("textbox", { name: "Table name" });
  await tableName.fill(name);
  await tableName.press("Enter");
}

test("without a gateway, the message appears within 10 s and editing and saving still work", async ({
  page,
}) => {
  await installFsAccessFake(page);
  await page.goto("/");
  await addTable(page, "orders");
  const tablesBefore = await canvas(page).locator("[data-table-id]").count();

  const started = Date.now();
  await header(page).getByRole("button", { name: "Generate SQL" }).click();
  await expect(unavailable(page)).toBeVisible({ timeout: 10_000 });
  expect(Date.now() - started).toBeLessThan(10_000); // SC-005
  await expect(
    sqlDialog(page).getByText("Your model is unchanged. Editing and saving still work."),
  ).toBeVisible();
  await expect(sqlDialog(page).getByRole("button", { name: "Try again" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sqlDialog(page)).toBeHidden();

  // The model is unchanged, and editing and saving work as before.
  expect(await canvas(page).locator("[data-table-id]").count()).toBe(tablesBefore);
  await addTable(page, "customer");
  await header(page).getByRole("button", { name: "Save" }).click();
  await expect(header(page)).not.toContainText("Unsaved changes");
  const saved = Object.values(await savedFiles(page));
  expect(saved).toHaveLength(1);
  expect(saved[0]).toContain('"name": "orders"');
  expect(saved[0]).toContain('"name": "customer"');
});

test("@services stopping the engine shows the message; Try again works once it is back", async ({
  page,
}) => {
  await openFixture(page, "valid", "minimal");
  const generate = header(page).getByRole("button", { name: "Generate SQL" });
  try {
    expect((await fetch(`${CONTROL}/stop`, { method: "POST" })).status).toBe(200);
    const started = Date.now();
    await generate.click();
    await expect(unavailable(page)).toBeVisible({ timeout: 10_000 });
    expect(Date.now() - started).toBeLessThan(10_000);
  } finally {
    // Restart even if an assertion failed, so later tests have an engine.
    expect((await fetch(`${CONTROL}/start`, { method: "POST" })).status).toBe(200);
  }
  // The restarted engine wrote a new credential; the gateway re-reads it after one 401.
  await sqlDialog(page).getByRole("button", { name: "Try again" }).click();
  await expect(sqlText(page)).toHaveValue(/CREATE TABLE customer/);
});
