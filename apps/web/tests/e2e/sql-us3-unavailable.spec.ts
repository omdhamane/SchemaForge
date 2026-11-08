/**
 * US-3 "The editor keeps working when SQL export is unavailable" (feature 003, T067; FR-005,
 * SC-005).
 *
 * - @preview-only: runs in the preview-based e2e job, where no gateway runs, so Vite's /api proxy
 *   answers 502.
 * - @services: stops the real engine mid-session and starts it again, through the native launcher
 *   (e2e:services) or Compose (e2e:container); see support/engineControl.ts.
 */
import { expect, test, type Page } from "@playwright/test";
import { installFsAccessFake, savedFiles } from "./support/fsAccessFake";
import { startEngine, stopEngine } from "./support/engineControl";
import { header, openFixture, sqlDialog, sqlText } from "./support/sqlExport";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const unavailable = (page: Page) =>
  sqlDialog(page).getByText("SQL export is temporarily unavailable.");

async function addTable(page: Page, name: string) {
  await tools(page).getByRole("button", { name: "Table" }).click();
  const tableName = properties(page).getByRole("textbox", { name: "Table name" });
  await tableName.fill(name);
  await tableName.press("Enter");
}

test("@preview-only without a gateway, the message appears within 10 s and editing and saving still work", async ({
  page,
}) => {
  // Precondition: no gateway behind the preview's /api proxy, so the proxy itself answers 502. A
  // running Compose stack once answered here (its gateway publishes the proxy's default port),
  // and the test failed on a generated script instead of on this cause.
  const probe = await page.request.get("/api/health/live", { failOnStatusCode: false });
  expect(
    probe.status(),
    `a gateway answered behind the preview's /api proxy (HTTP ${probe.status()}); stop it ` +
      "(e.g. docker compose down) or point SF_GATEWAY_PORT at a closed port",
  ).toBe(502);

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
    await stopEngine();
    const started = Date.now();
    await generate.click();
    await expect(unavailable(page)).toBeVisible({ timeout: 10_000 });
    expect(Date.now() - started).toBeLessThan(10_000);
  } finally {
    // Restart even if an assertion failed, so later tests have an engine.
    await startEngine();
  }
  // The restarted engine wrote a new credential; the gateway re-reads it after one 401.
  await sqlDialog(page).getByRole("button", { name: "Try again" }).click();
  await expect(sqlText(page)).toHaveValue(/CREATE TABLE customer/);
});
