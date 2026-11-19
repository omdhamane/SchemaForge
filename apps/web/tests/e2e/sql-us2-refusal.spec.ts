/**
 * US-2 "Errors block generation; warnings don't" (feature 003, T062; FR-004, FR-021, SC-004).
 * Tagged @services: runs against the real engine and gateway (playwright.services.config.ts).
 */
import { expect, test, type Page } from "@playwright/test";
import { header, openFixture, sqlDialog, sqlText } from "./support/sqlExport";
import { chooseType } from "./support/editing";

const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const badge = (page: Page) => header(page).getByRole("button", { name: /^Validation:/ });

test("@services refusal lists the error, activates it, and the fixed model generates", async ({
  page,
}) => {
  await openFixture(page, "semantic", "error-and-warning");
  // The editor's own verdict, before asking the engine.
  await expect(badge(page)).toHaveAccessibleName("Validation: 1 error, 1 warning");

  const generate = header(page).getByRole("button", { name: "Generate SQL" });
  await generate.click();
  await expect(
    sqlDialog(page).getByRole("heading", { name: /SQL can't be generated: 1 error/ }),
  ).toBeVisible();
  const issueButtons = sqlDialog(page).getByRole("list", { name: "Issues" }).getByRole("button");
  await expect(issueButtons).toHaveCount(2); // the engine reports the same two issues
  await expect(issueButtons.first()).toContainText("SF-V062");
  await expect(issueButtons.first()).toContainText("orders_customer_id_fkey");
  await expect(issueButtons.nth(1)).toContainText("SF-V012");
  await expect(issueButtons.first()).toBeFocused();
  await expect(sqlText(page)).toHaveCount(0); // no script

  // Activating the error closes the dialog and selects the foreign key.
  await issueButtons.first().click();
  await expect(sqlDialog(page)).toBeHidden();
  await expect(properties(page).getByRole("combobox", { name: /on delete/i })).toBeFocused();

  // Fix the type mismatch: the child column becomes bigint like its parent.
  await node(page, "orders").click();
  await chooseType(
    properties(page)
      .getByRole("group", { name: "Column customer_id" })
      .getByRole("combobox", { name: "Type" }),
    "bigint",
  );
  await expect(badge(page)).toHaveAccessibleName("Validation: 0 errors, 1 warning");

  await generate.click();
  await expect(sqlText(page)).toHaveValue(/CONSTRAINT orders_customer_id_fkey FOREIGN KEY/);
  const warnings = sqlDialog(page).getByRole("list", { name: "Warnings" });
  await expect(warnings).toContainText("SF-V012");
  await expect(warnings).toContainText("audit_log");
});
