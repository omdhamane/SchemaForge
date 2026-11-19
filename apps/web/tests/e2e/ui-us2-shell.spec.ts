/**
 * T023 (feature 006; US2 AS1 – AS5, SC-004, SC-006; @stack): one header everywhere, help at the
 * same place, one click back to Projects, and the project tools within two activations of the
 * dashboard. The "Continue" card arrives with US4; until then the project's link is the entry.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { addTable, newProject, saveStatus, signUp } from "./support/accounts";

const banner = (page: Page) => page.getByRole("banner");

/** The help control: first on the right of the header, at the same place on every page. */
async function helpBox(page: Page, name: string) {
  const help = banner(page).getByRole("button", { name, exact: true });
  await expect(help).toBeVisible();
  return help.boundingBox();
}

test.describe("US2 consistent shell @stack", () => {
  test("the header and help are the same on every page, and axe passes (AS1, AS4)", async ({
    page,
  }) => {
    await page.goto("/sign-in");
    await expect(banner(page)).toHaveClass(/\bbg-header\b/);
    const signInHelp = await helpBox(page, "Help");
    await expectNoA11yViolations(page);

    await page.goto("/sign-up");
    expect(await helpBox(page, "Help")).toEqual(signInHelp);
    await expectNoA11yViolations(page);

    await signUp(page);
    const dashboardHelp = await helpBox(page, "Help");
    await expect(
      banner(page)
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: "Projects" }),
    ).toHaveAttribute("aria-current", "page");
    await expectNoA11yViolations(page);

    await newProject(page, "Shop");
    const editorHelp = await helpBox(page, "Keyboard shortcuts");
    expect(editorHelp?.y).toBe(dashboardHelp?.y);
    await expectNoA11yViolations(page);

    await banner(page).getByRole("button", { name: "Run in sandbox" }).click();
    await expect(page.getByRole("dialog", { name: "Sandbox" })).toBeVisible();
    await expect(banner(page)).toBeAttached();
  });

  test("the breadcrumb returns to Projects in one activation (AS2)", async ({ page }) => {
    await signUp(page);
    await newProject(page, "Shop");
    await addTable(page, "customer");
    await expect(saveStatus(page)).toHaveText(/Saved/, { timeout: 10_000 });
    const crumb = banner(page).getByRole("navigation", { name: "Breadcrumb" });
    await expect(crumb.getByText("Shop")).toHaveAttribute("aria-current", "page");
    await crumb.getByRole("link", { name: "Projects" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  });

  test("the sandbox, Generate SQL and History are two activations from the dashboard (AS3)", async ({
    page,
  }) => {
    await signUp(page);
    await newProject(page, "Shop");
    await page.goto("/");
    for (const tool of ["Run in sandbox", "Generate SQL", "History"]) {
      await page.getByRole("link", { name: "Shop", exact: true }).click(); // 1
      await banner(page).getByRole("button", { name: tool, exact: true }).click(); // 2
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await page.goto("/");
    }
  });
});
