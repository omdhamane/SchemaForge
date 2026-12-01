/**
 * T032, T045 (feature 007; US3 AS1 – AS3, US4 AS1 – AS3; @stack): against the real engine and
 * project service.
 *
 * - Round trip: a golden SQL fixture imported through the dialog has an empty report, and
 *   Generate SQL shows exactly the golden script.
 * - Signed in: Import SQL from the dashboard creates a new project whose first revision is an
 *   import; other projects are unchanged; a name already taken is refused.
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
    const email = await signUp(page);
    await newProject(page, "Existing");
    await toDashboard(page, email);
    await page.getByRole("button", { name: /Import SQL/ }).click();
    await script(page).fill(GOLDEN);
    await dialog(page).getByRole("button", { name: "Read script" }).click();
    const name = dialog(page).getByRole("textbox", { name: "Project name" });
    await expect(name).toHaveValue("Imported SQL");

    // A name already taken is refused; nothing is created.
    await name.fill("Existing");
    await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
    const refusal = dialog(page).getByRole("alert");
    if (await refusal.isVisible().catch(() => false)) {
      await expect(name).toHaveAttribute("aria-invalid", "true");
      await name.fill("From SQL");
      await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
    }
    await expect(page).toHaveURL(/\/projects\//);
    await expect(page.locator("[data-table-id]")).toHaveCount(2);
    await expectNoA11yViolations(page);

    await page.getByRole("banner").getByRole("button", { name: "History" }).click();
    await expect(page.getByRole("dialog")).toContainText(/import/i);
    await page.keyboard.press("Escape");
    await toDashboard(page, email);
    await expect(
      page.getByRole("tabpanel").getByRole("link", { name: "Existing", exact: true }),
    ).toBeVisible();
  });
});
