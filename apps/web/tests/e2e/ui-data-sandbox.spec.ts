/**
 * T026 (feature 010; US5 AS1 – AS2; FR-040 – FR-043; ADR-0016; @stack): "Check data in sandbox"
 * runs the saved revision with its rows on the real sandbox; the result lists each table's stored
 * rows. Runs only under playwright.container.config.ts (the whole stack).
 */
import { expect, test } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { signUp } from "./support/accounts";
import { installFsAccessFake } from "./support/fsAccessFake";
import { importProject, panel } from "./support/sandbox";

test.describe("data in the sandbox @stack", () => {
  test("the stored rows of every table are shown (US5 AS1)", async ({ page }) => {
    await installFsAccessFake(page);
    await signUp(page);
    await importProject(page, "valid", "data-basic");

    await page
      .locator("[data-table-id]")
      .first()
      .getByRole("button", { name: /^Actions for table / })
      .click();
    await page.getByRole("menuitem", { name: "Edit data…" }).click();
    await page
      .getByRole("dialog", { name: /^Data of / })
      .getByRole("button", { name: "Check data in sandbox" })
      .click();

    await expect(panel(page)).toBeVisible();
    await expect(panel(page)).toContainText("Succeeded", { timeout: 60_000 });
    const result = panel(page).getByRole("tabpanel");
    await expect(
      result.getByRole("table", { name: /Stored rows of customer \(3 rows\)/ }),
    ).toBeVisible();
    await expect(
      result.getByRole("table", { name: /Stored rows of purchase \(2 rows\)/ }),
    ).toBeVisible();
    // Hostile text came back as text.
    await expect(result).toContainText("'); DROP TABLE customer; --");
    await expectNoA11yViolations(page);
  });
});
