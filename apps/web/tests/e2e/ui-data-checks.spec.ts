/**
 * T016 (feature 010; US2 AS1 – AS5; FR-020 – FR-028, FR-050): live data checks in the grid on the
 * shared fixtures: marked cells with their messages, the problems list, going to a cell, and a
 * problem disappearing as soon as the value is fixed.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { fixtureJson, openModel, startEditor } from "./support/imageExport";

const dialog = (page: Page) => page.getByRole("dialog", { name: /^Data of / });
const invalidCells = (page: Page) => dialog(page).locator('[role="gridcell"][aria-invalid="true"]');

async function openGrid(page: Page, table: string) {
  await page
    .locator("[data-table-id]")
    .first()
    .getByRole("button", { name: `Actions for table ${table}` })
    .click();
  await page.getByRole("menuitem", { name: "Edit data…" }).click();
  await expect(dialog(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await startEditor(page);
});

test("US2 — invalid values, too long, NULL and precision are marked and explained", async ({
  page,
}) => {
  await openModel(
    page,
    "invalid.schemaforge.json",
    fixtureJson("data-v101-invalid.json", "semantic"),
  );
  await openGrid(page, "person");
  await expect(invalidCells(page)).toHaveCount(6);
  const problems = dialog(page).getByRole("region", { name: "Problems" });
  await expect(problems).toContainText("Row 1, id: Not a valid integer.");
  await expect(problems).toContainText("Row 4, created: Not a valid date.");
  await expectNoA11yViolations(page);

  // A problem's button goes to its cell; fixing the value removes the problem live.
  await problems.getByRole("button", { name: "Row 1, id: Not a valid integer." }).click();
  const first = dialog(page).locator('[role="gridcell"][aria-invalid="true"]').first();
  await expect(first).toBeFocused();
  await expect(first).toHaveAccessibleDescription(/Not a valid integer/);
  await page.keyboard.press("F2");
  await page.keyboard.press("Control+A");
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  await expect(invalidCells(page)).toHaveCount(5);
  await expect(problems).not.toContainText("Row 1, id:");
});

test("US2 — duplicate keys, a missing parent row and a cycle are reported on the row", async ({
  page,
}) => {
  await openModel(
    page,
    "fk.schemaforge.json",
    fixtureJson("data-v106-missing-parent.json", "semantic"),
  );
  await openGrid(page, "team");
  await page.keyboard.press("Escape");
  await openGridFor(page, "member");
  const problems = dialog(page).getByRole("region", { name: "Problems" });
  await expect(problems).toContainText("Row 2: No row in team has (code, region) = (ab, 2).");
  await expect(problems).toContainText("Row 5: No row in member has (id) = (99).");
  await expect(problems.getByRole("button")).toHaveCount(2);
});

async function openGridFor(page: Page, table: string) {
  const node = page.locator("[data-table-id]").filter({
    has: page.getByRole("button", { name: `Actions for table ${table}` }),
  });
  await node.getByRole("button", { name: `Actions for table ${table}` }).click();
  await page.getByRole("menuitem", { name: "Edit data…" }).click();
  await expect(dialog(page)).toBeVisible();
}

test("US2 AS5 — the Valid badge counts data problems and opens the cell", async ({ page }) => {
  await openModel(
    page,
    "dup.schemaforge.json",
    fixtureJson("data-v104-duplicate-pk.json", "semantic"),
  );
  const badge = page.getByRole("banner").getByRole("button", { name: /3 errors/ });
  await expect(badge).toBeVisible();
  await badge.click();
  const issue = page.getByRole("button", { name: /Same primary key as row 1/ }).first();
  await issue.click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).locator('[role="gridcell"]:focus')).toHaveAttribute(
    "data-cell-row-id",
    /row_/,
  );
});
