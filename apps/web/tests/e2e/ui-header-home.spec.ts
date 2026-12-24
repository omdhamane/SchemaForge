/**
 * The SchemaForge logo and name in the header link home (`/`) on every page. Signed in, from the
 * editor it opens the Schemas dashboard; with unsaved changes in a local model it asks first
 * (the existing unsaved-changes guard). The session and the project list are stubbed: no stack.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";

const home = (page: Page) =>
  page.getByRole("banner").getByRole("link", { name: "SchemaForge home" });
const schemasLink = (page: Page) =>
  page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Schemas", exact: true });

async function signedIn(page: Page) {
  await page.route("**/api/v1/auth/refresh", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        accessToken: "e2e-token",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        user: { id: "u-1", email: "ana@example.com" },
      }),
    }),
  );
  await page.route("**/api/v1/projects?**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: '{"projects":[]}' }),
  );
}

test.beforeEach(async ({ page }) => {
  await signedIn(page);
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: "Account: ana@example.com" })).toBeVisible();
});

test("from the editor, the logo opens the Schemas dashboard", async ({ page }) => {
  await expect(home(page)).toHaveAttribute("href", "/");
  await expectNoA11yViolations(page);
  await home(page).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(schemasLink(page)).toHaveAttribute("aria-current", "page");
  // The dashboard's header links home too.
  await expect(home(page)).toHaveAttribute("href", "/");
});

test("with unsaved changes it asks first; Cancel stays, Discard leaves", async ({ page }) => {
  await page
    .getByRole("complementary", { name: "Modeling Tools" })
    .getByRole("button", { name: "Add Table" })
    .click();
  await expect(page.locator("[data-table-id]")).toHaveCount(1);

  await home(page).click();
  const ask = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toBeHidden();
  await expect(page).toHaveURL(/\/editor$/);
  await expect(page.locator("[data-table-id]")).toHaveCount(1);

  await home(page).click();
  await ask.getByRole("button", { name: "Discard changes" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(schemasLink(page)).toHaveAttribute("aria-current", "page");
});
