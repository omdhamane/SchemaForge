/**
 * Feature 015 (US2; FR-004 – FR-006, SC-004): Manage schemas from the dashboard and the header,
 * the table with counts and size, rename, duplicate, archive/restore, and permanent delete with
 * the type-the-name dialog; axe on the view and the dialog. Projects API stubbed: no stack.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { schema, stubSignedIn } from "./support/stubbedProjects";

const table = (page: Page) => page.getByRole("table", { name: "Your schemas" });

test("reachable from the dashboard and the header; lists every schema with its numbers", async ({
  page,
}) => {
  await stubSignedIn(page, [
    schema(1, "Shop", { tables: 3, rows: 12, revisions: 4, storageBytes: 5120 }),
    schema(2, "Old", { archived: true, updatedAt: "2026-11-01T00:00:00Z" }),
  ]);
  await page.goto("/");
  await page.getByRole("link", { name: "Manage schemas" }).last().click();
  await expect(page).toHaveURL(/\/schemas$/);
  await expect(page.getByRole("heading", { name: "Manage schemas", level: 1 })).toBeFocused();
  await expect(
    page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Manage/ }),
  ).toHaveAttribute("aria-current", "page");

  const shop = table(page).getByRole("row", { name: /Shop/ });
  await expect(shop.getByRole("cell").nth(0)).toHaveText("3");
  await expect(shop.getByRole("cell").nth(1)).toHaveText("12");
  await expect(shop.getByRole("cell").nth(2)).toHaveText("4");
  await expect(shop.getByRole("cell").nth(3)).toHaveText("~5.0 KB");
  await expect(table(page).getByRole("row", { name: /Old/ })).toContainText("Archived");
  await expectNoA11yViolations(page);

  // Header link back and forth.
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Schemas", exact: true })
    .click();
  await expect(page).toHaveURL(/\/$/);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /Manage/ })
    .click();
  await expect(table(page)).toBeVisible();
});

test("rename, duplicate, archive and restore by keyboard", async ({ page }) => {
  await stubSignedIn(page, [schema(1, "Shop"), schema(2, "Old", { archived: true })]);
  await page.goto("/schemas");
  await page.getByRole("button", { name: "Actions for Shop" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Schema name").fill("Store");
  await page.keyboard.press("Enter");
  await expect(table(page).getByRole("link", { name: "Store" })).toBeVisible();

  await page.getByRole("button", { name: "Actions for Store" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.getByText('Created "Store (copy)"')).toBeVisible();

  await page.getByRole("button", { name: "Actions for Old" }).click();
  await page.getByRole("menuitem", { name: "Restore to list" }).click();
  await expect(page.getByText('Restored "Old"')).toBeVisible();
  await expect(table(page).getByRole("row", { name: /Old/ })).not.toContainText("Archived");

  await page.getByRole("button", { name: "Actions for Store", exact: true }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText('Archived "Store"')).toBeVisible();
});

test("delete requires the exact name and removes the schema", async ({ page }) => {
  const stub = await stubSignedIn(page, [schema(1, "Shop"), schema(2, "Other")]);
  await page.goto("/schemas");
  await page.getByRole("button", { name: "Actions for Shop" }).click();
  await page.getByRole("menuitem", { name: "Delete permanently…" }).click();
  const dialog = page.getByRole("alertdialog", { name: /Delete .Shop.\?/ });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("sandbox runs and worksheet sessions");
  const confirm = dialog.getByRole("button", { name: "Delete permanently" });
  await expect(confirm).toBeDisabled();
  await expectNoA11yViolations(page);

  await dialog.getByLabel("Type Shop to confirm").fill("Sho");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type Shop to confirm").fill("Shop");
  await expect(confirm).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Deleted "Shop" permanently')).toBeVisible();
  await expect(table(page).getByRole("link", { name: "Shop" })).toHaveCount(0);
  expect(stub.deleted).toEqual([schema(1, "Shop").id]);

  // Cancel keeps it.
  await page.getByRole("button", { name: "Actions for Other" }).click();
  await page.getByRole("menuitem", { name: "Delete permanently…" }).click();
  await page.keyboard.press("Escape");
  await expect(table(page).getByRole("link", { name: "Other" })).toBeVisible();
});

test("signed out, /schemas goes to sign-in", async ({ page }) => {
  await page.goto("/schemas");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fschemas$/);
});
