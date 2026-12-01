/**
 * T032, T045 (feature 007; US3 AS1 – AS3, US4 AS1 – AS3; @stack): against the real engine and
 * project service.
 *
 * - Round trip: a golden SQL fixture imported through the dialog has an empty report, and
 *   Generate SQL shows exactly the golden script.
 * - Signed in: Import SQL from the dashboard creates a new project whose first revision is an
 *   import; other projects are unchanged; a name already taken is made unique.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { newProject, signUp, toDashboard } from "./support/accounts";

const GOLDEN = readFileSync(
  fileURLToPath(
    new URL(
      "../../../../packages/contracts/fixtures/sql/v1/valid/composite-fk.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);
const dialog = (page: Page) => page.getByRole("dialog", { name: "Import SQL" });
const script = (page: Page) => dialog(page).getByRole("textbox", { name: "PostgreSQL script" });

test.describe("SQL import @stack", () => {
  test("SchemaForge's own SQL comes back unchanged (US4)", async ({ page }) => {
    await page.goto("/editor");
    await page.getByRole("banner").getByRole("button", { name: "File menu" }).click();
    await page.getByRole("menuitem", { name: "Import SQL…" }).click();
    await script(page).fill(GOLDEN);
    await dialog(page).getByRole("button", { name: "Read script" }).click();
    await expect(dialog(page)).toContainText("Everything in the script was imported.");
    await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.locator("[data-table-id]")).toHaveCount(2);
    await page.getByRole("banner").getByRole("button", { name: "Generate SQL" }).click();
    const preview = page.getByRole("dialog").getByRole("textbox");
    await expect(preview).toHaveValue(GOLDEN);
  });

  test("signed in: a new project from the dashboard (US3)", async ({ page }) => {
    // A fresh account, so the dashboard holds only this test's projects.
    const email = await signUp(page);
    const existing = await newProject(page, "Existing");
    await toDashboard(page, email);
    await page.getByRole("button", { name: /Import SQL/ }).click();
    await script(page).fill(GOLDEN);
    await dialog(page).getByRole("button", { name: "Read script" }).click();
    const name = dialog(page).getByRole("textbox", { name: "Project name" });
    await expect(name).toHaveValue("Imported schema");

    // A name already taken is made unique: a new project, never the existing one (FR-006).
    await name.fill("Existing");
    await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
    expect(page.url()).not.toBe(existing);
    await expect(
      page.getByRole("banner").getByTitle("Existing (2)", { exact: true }),
    ).toBeVisible();
    await expect(page.locator("[data-table-id]")).toHaveCount(2);
    await expectNoA11yViolations(page);

    await page.getByRole("banner").getByRole("button", { name: "History" }).click();
    await expect(page.getByRole("dialog")).toContainText(/import/i);
    await page.keyboard.press("Escape");
    await toDashboard(page, email);
    const grid = page.getByRole("list", { name: "Projects", exact: true });
    await expect(grid.getByRole("listitem")).toHaveCount(2);
    await expect(grid.getByRole("link", { name: "Existing", exact: true })).toHaveCount(1);
    await expect(grid.getByRole("link", { name: "Existing", exact: true })).toHaveAttribute(
      "href",
      new URL(existing).pathname,
    );
    await expect(grid.getByRole("link", { name: "Existing (2)", exact: true })).toHaveCount(1);
  });
});
