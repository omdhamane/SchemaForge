/**
 * T041 — feature 005 US1 "Run my project's SQL in a disposable database" against the whole stack
 * (FR-001 – FR-006, FR-020 – FR-024a, FR-050, SC-001, SC-009; @stack). axe runs on each tab and
 * status.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { addTable, signUp } from "./support/accounts";
import { installFsAccessFake, stageFile } from "./support/fsAccessFake";
import { golden } from "./support/sqlExport";

const FIXTURES = join(
  import.meta.dirname,
  "../../../../packages/contracts/fixtures/canonical-schema/v1",
);
const fixture = (group: string, name: string) =>
  readFileSync(join(FIXTURES, group, `${name}.json`), "utf8");

const panel = (page: Page) => page.getByRole("dialog", { name: "Sandbox" });
const runButton = (page: Page) =>
  page.getByRole("banner").getByRole("button", { name: "Run in sandbox" });

/** Imports a fixture as a new project through the dashboard and waits for the editor. */
async function importProject(page: Page, group: string, name: string) {
  await stageFile(page, `${name}.schemaforge.json`, fixture(group, name));
  await page.getByRole("button", { name: /Import file/ }).click();
  await page
    .getByRole("dialog", { name: "Import file" })
    .getByRole("button", { name: "Import" })
    .click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
}

/** The Script tab's text without its (hidden) line numbers. */
const scriptText = (page: Page) =>
  panel(page)
    .getByLabel("Script text")
    .evaluate((pre) =>
      [...pre.children]
        .map((line) => {
          const copy = line.cloneNode(true) as HTMLElement;
          copy.querySelector("[aria-hidden]")?.remove();
          return copy.textContent ?? "";
        })
        .join(""),
    );

test.describe("US1 sandbox @stack", () => {
  test.beforeEach(async ({ page }) => {
    await installFsAccessFake(page);
    await signUp(page);
  });

  test("two related tables → Succeeded with their objects; the script is Generate SQL's (AS1 – AS4)", async ({
    page,
  }) => {
    await importProject(page, "valid", "composite-fk");
    await runButton(page).click();
    await expect(panel(page).getByRole("status")).toContainText(/Queued|Running|Succeeded/);
    await expect(panel(page).getByRole("status")).toHaveText("Succeeded", { timeout: 30_000 });
    await expect(panel(page)).toContainText("Revision 1");
    await expectNoA11yViolations(page);

    await expect(panel(page).getByText("Table order_line, 2 columns")).toBeVisible();
    await expect(panel(page).getByText("Table shipment, 3 columns")).toBeVisible();
    const constraints = panel(page).getByRole("table", { name: "Constraints of shipment" });
    await expect(constraints).toContainText("foreignKey");
    await expect(constraints).toContainText("order_line (order_id, line_no), on delete no action");

    await panel(page).getByRole("tab", { name: "Log" }).click();
    await expect(panel(page).getByRole("list", { name: "Run log" })).toBeVisible();
    await expectNoA11yViolations(page);

    await panel(page).getByRole("tab", { name: "Script" }).click();
    await expect(panel(page).getByLabel("Script text")).toBeVisible();
    expect(await scriptText(page)).toBe(golden("valid", "composite-fk"));
    await expectNoA11yViolations(page);

    // Escape closes the panel and returns focus to the button.
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
    await expect(runButton(page)).toBeFocused();
  });

  test("a revision with errors is refused with the engine's issues, and nothing runs (FR-004)", async ({
    page,
  }) => {
    await importProject(page, "semantic", "error-and-warning");
    await runButton(page).click();
    const refusal = page.getByRole("alertdialog", { name: "Can't run this revision" });
    await expect(refusal).toContainText("This revision has errors. Fix them before running it.");
    await expect(refusal.getByRole("list", { name: "Issues" })).toContainText(
      "customer_id (text) and id (bigint) have incompatible types",
    );
    await expectNoA11yViolations(page);
    await refusal.getByRole("button", { name: "OK" }).click();
    await expect(panel(page)).toBeHidden();
    await expect(runButton(page)).toBeFocused();
  });

  test("with unsaved changes, Save and run saves and runs the new revision (FR-006)", async ({
    page,
  }) => {
    await importProject(page, "valid", "minimal");
    await addTable(page, "extra");
    await runButton(page).click();
    const question = page.getByRole("alertdialog", { name: "Run the saved revision?" });
    await expect(question.getByRole("button", { name: "Save and run" })).toBeFocused();
    await expectNoA11yViolations(page);
    await question.getByRole("button", { name: "Save and run" }).click();
    await expect(panel(page)).toContainText("Revision 2");
    await expect(panel(page).getByRole("status")).toHaveText("Succeeded", { timeout: 30_000 });
    await expect(panel(page).getByText(/^Table extra, /)).toBeVisible();
  });
});
