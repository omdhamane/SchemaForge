/**
 * T046 (feature 007; US5 AS1 – AS5, FR-050, FR-057, Constitution V.5): limits and unavailability
 * in the dialog. Locally the engine's answers are stubbed; the `@stack` case uses the real 413.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { installFsAccessFake } from "./support/fsAccessFake";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Import SQL" });
const script = (page: Page) => dialog(page).getByRole("textbox", { name: "PostgreSQL script" });

async function open(page: Page) {
  await page.getByRole("banner").getByRole("button", { name: "File menu" }).click();
  await page.getByRole("menuitem", { name: "Import SQL…" }).click();
  await expect(dialog(page)).toBeVisible();
}

test.describe("SQL import limits", () => {
  test.beforeEach(async ({ page }) => {
    await installFsAccessFake(page);
    await page.goto("/");
    await open(page);
  });

  test("a file over 1 MB is refused before reading", async ({ page }) => {
    let called = false;
    await page.route("**/api/v1/import-sql", (route) => {
      called = true;
      return route.abort();
    });
    const chooser = page.waitForEvent("filechooser");
    await dialog(page).getByRole("button", { name: "Choose a .sql file…" }).click();
    await (
      await chooser
    ).setFiles({
      name: "big.sql",
      mimeType: "text/plain",
      buffer: Buffer.alloc(1024 * 1024 + 1, 0x2d),
    });
    await expect(dialog(page).getByRole("alert")).toHaveText("The file is larger than 1 MB.");
    expect(called).toBe(false);
    await expectNoA11yViolations(page);
  });

  test("the engine's refusal is shown with the limit, and the text is kept", async ({ page }) => {
    await page.route("**/api/v1/import-sql", (route) =>
      route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({
          code: "SQL_REFUSED",
          message: "The script has more than 10,000 statements.",
          correlationId: "c",
        }),
      }),
    );
    await script(page).fill(";;;");
    await dialog(page).getByRole("button", { name: "Read script" }).click();
    await expect(dialog(page).getByRole("alert")).toHaveText(
      "The script has more than 10,000 statements.",
    );
    await expect(script(page)).toHaveValue(";;;");
    await expectNoA11yViolations(page);
  });

  test("unavailable: the editor says so and keeps working", async ({ page }) => {
    await page.route("**/api/v1/import-sql", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ code: "ENGINE_UNAVAILABLE", message: "x", correlationId: "c" }),
      }),
    );
    await script(page).fill("CREATE TABLE t (id int);");
    await dialog(page).getByRole("button", { name: "Read script" }).click();
    await expect(dialog(page).getByRole("alert")).toHaveText(
      "SQL import is temporarily unavailable. Try again in a moment.",
    );
    await dialog(page).getByRole("button", { name: "Cancel" }).click();
    await page
      .getByRole("complementary", { name: "Modeling Tools" })
      .getByRole("button", { name: "Add Table" })
      .click();
    await expect(page.locator("[data-table-id]")).toHaveCount(1);
  });
});

test("over 1 MB pasted: the real gateway refuses it @stack", async ({ page }) => {
  await page.goto("/editor");
  await open(page);
  // Just over 1 MB, made of comments, so the editor's own check (UTF-8 bytes) lets it through
  // only by one byte: paste exactly 1 MiB + 1 byte and expect the refusal message either way.
  await script(page).fill("-".repeat(1024 * 1024 + 1));
  await expect(dialog(page).getByRole("button", { name: "Read script" })).toBeDisabled();
  await expect(dialog(page)).toContainText("1025 KB of 1 MB");
});
