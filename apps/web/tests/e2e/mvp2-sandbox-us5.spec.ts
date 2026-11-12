/**
 * T072 — feature 005 US5 "Run history that expires" against the whole stack (FR-024, FR-025,
 * SC-009; @stack): three runs of three revisions, listed newest first; opening an older one; axe
 * on the History tab.
 */
import { expect, test } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { addTable, saveStatus, signUp } from "./support/accounts";
import { installFsAccessFake } from "./support/fsAccessFake";
import { importProject, openRunHistory, panel, runButton } from "./support/sandbox";

test.describe("US5 sandbox history @stack", () => {
  test("three runs newest first; an older one opens with its result", async ({ page }) => {
    test.setTimeout(120_000);
    await installFsAccessFake(page);
    await signUp(page);
    await importProject(page, "valid", "minimal");

    for (const [revision, table] of [
      [1, null],
      [2, "second"],
      [3, "third"],
    ] as const) {
      if (table) {
        await addTable(page, table);
        await expect(saveStatus(page)).toHaveText(/^Saved \d/, { timeout: 15_000 });
      }
      await runButton(page).click();
      await expect(panel(page)).toContainText(`Revision ${revision}`);
      await expect(panel(page).getByRole("status")).toHaveText("Succeeded", { timeout: 30_000 });
      await page.keyboard.press("Escape");
      await expect(panel(page)).toBeHidden();
    }

    await openRunHistory(page);
    const rows = panel(page).getByRole("list", { name: "Sandbox runs" }).getByRole("listitem");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("Revision 3");
    await expect(rows.nth(1)).toContainText("Revision 2");
    await expect(rows.nth(2)).toContainText("Revision 1");
    await expect(rows.nth(2)).toContainText("Succeeded");
    await expectNoA11yViolations(page);

    await rows
      .nth(2)
      .getByRole("button", { name: /^Open the run of revision 1/ })
      .click();
    await expect(panel(page)).toContainText("Revision 1");
    await expect(panel(page).getByRole("status")).toHaveText("Succeeded");
    await expect(panel(page).getByText(/^Table customer, /)).toBeVisible();
    await expect(panel(page).getByText(/^Table second, /)).toHaveCount(0);
  });
});
