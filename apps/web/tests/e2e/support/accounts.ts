/**
 * Feature 004 e2e helpers: fresh accounts, projects and edits through the UI only (no test-only
 * API), against the whole stack.
 */
import { expect, type Page } from "@playwright/test";

export const PASSWORD = "a long and unusual passphrase";

export const newEmail = (prefix = "e2e") => `${prefix}-${crypto.randomUUID()}@example.com`;

/** Signs up a fresh account and waits for the dashboard. */
export async function signUp(page: Page, email = newEmail()): Promise<string> {
  await page.goto("/sign-up");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  return email;
}

/** "New project" on the dashboard; waits for the project in the editor and returns its URL. */
export async function newProject(page: Page, name: string): Promise<string> {
  await page.getByRole("button", { name: /New project/ }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Project name").fill(name);
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("banner").getByTitle(name, { exact: true })).toBeVisible();
  return page.url();
}

/** Adds a table through the Modeling Tools panel (an edit that bumps the revision). */
export async function addTable(page: Page, name: string): Promise<void> {
  await page
    .getByRole("complementary", { name: "Modeling Tools" })
    .getByRole("button", { name: "Table" })
    .click();
  const field = page
    .getByRole("complementary", { name: "Properties" })
    .getByRole("textbox", { name: "Table name" });
  await field.fill(name);
  await field.press("Enter");
  await expect(tableOnCanvas(page, name)).toBeVisible();
}

export const tableOnCanvas = (page: Page, name: string) =>
  page
    .getByRole("main", { name: "Schema canvas" })
    .getByRole("group", { name: new RegExp(`^Table ${name},`) });

export const saveStatus = (page: Page) => page.getByRole("banner").getByRole("status").first();

/** Back to the dashboard through the account menu. */
export async function toDashboard(page: Page, email: string): Promise<void> {
  await page.getByRole("button", { name: `Account: ${email}` }).click();
  await page.getByRole("menuitem", { name: "Projects" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  // The menu fades out; axe would otherwise see its half-transparent items.
  await expect(page.locator(`[role="menu"]`)).toHaveCount(0);
}
