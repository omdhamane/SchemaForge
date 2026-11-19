/**
 * T074 — US3 acceptance scenarios 1 – 6 and the spec edge cases against the whole stack (FR-021 –
 * FR-027, SC-003, SC-004; @stack).
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import {
  addTable,
  newProject,
  saveStatus,
  signUp,
  tableOnCanvas,
  toDashboard,
} from "./support/accounts";

const mod = process.platform === "darwin" ? "Meta" : "Control";

async function waitSaved(page: Page) {
  await expect(saveStatus(page)).toHaveText(/^Saved \d/, { timeout: 10_000 });
}

test.describe("US3 save, autosave, conflicts @stack", () => {
  test("autosave lands within 5 s of the last edit; Ctrl+S saves at once (AS1, AS2, SC-004)", async ({
    page,
  }) => {
    await signUp(page);
    await newProject(page, "Autosave");
    await addTable(page, "customer");
    await expect(saveStatus(page)).toHaveText(/Unsaved changes|Saving…|Saved/);
    const editedAt = Date.now();
    await waitSaved(page);
    expect(Date.now() - editedAt).toBeLessThan(5_000 + 1_000);

    await addTable(page, "orders");
    await page.keyboard.press(`${mod}+S`);
    await waitSaved(page);
    await page.reload();
    await expect(tableOnCanvas(page, "orders")).toBeVisible();
  });

  test("two tabs: the second save conflicts; Save as copy keeps both versions (AS3, AS5)", async ({
    context,
  }) => {
    const first = await context.newPage();
    const email = await signUp(first);
    const url = await newProject(first, "Shared");
    const second = await context.newPage();
    await second.goto(url);
    await expect(second.getByRole("banner").getByTitle("Shared", { exact: true })).toBeVisible();

    await addTable(first, "from_first");
    await waitSaved(first);
    await addTable(second, "from_second");
    const conflict = second.getByRole("alertdialog", { name: "This project changed elsewhere" });
    await expect(conflict).toBeVisible({ timeout: 10_000 });
    await expectNoA11yViolations(second);
    await conflict.getByRole("button", { name: "Save as copy" }).click();
    await expect(
      second.getByRole("banner").getByTitle("Shared (copy)", { exact: true }),
    ).toBeVisible();
    await expect(tableOnCanvas(second, "from_second")).toBeVisible();
    // The copy is created with the local model, so it is saved already.
    await expect(saveStatus(second)).toHaveText(/^Saved/);

    // The original keeps the first tab's change.
    await first.reload();
    await expect(tableOnCanvas(first, "from_first")).toBeVisible();
    await expect(tableOnCanvas(first, "from_second")).toHaveCount(0);
    await toDashboard(first, email);
    await expect(
      first.getByRole("tabpanel").getByRole("link", { name: "Shared (copy)" }),
    ).toBeVisible();
  });

  test("Reload latest discards the local change after a confirmation (AS4)", async ({
    context,
  }) => {
    const first = await context.newPage();
    await signUp(first);
    const url = await newProject(first, "Reload");
    const second = await context.newPage();
    await second.goto(url);
    await expect(second.getByRole("banner").getByTitle("Reload", { exact: true })).toBeVisible();
    await addTable(first, "kept");
    await waitSaved(first);
    await addTable(second, "dropped");
    const conflict = second.getByRole("alertdialog", { name: "This project changed elsewhere" });
    await conflict.getByRole("button", { name: "Reload latest" }).click({ timeout: 10_000 });
    await second
      .getByRole("alertdialog", { name: "Discard your changes?" })
      .getByRole("button", { name: "Discard and reload" })
      .click();
    await expect(tableOnCanvas(second, "kept")).toBeVisible();
    await expect(tableOnCanvas(second, "dropped")).toHaveCount(0);
  });

  test("offline: 'Not saved — retrying', then saved without any action (AS6)", async ({ page }) => {
    await signUp(page);
    await newProject(page, "Offline");
    await page.route("**/api/v1/projects/*/revisions?*", (route) => route.abort());
    await addTable(page, "while_offline");
    await expect(saveStatus(page)).toHaveText("Not saved — retrying", { timeout: 10_000 });
    await page.unroute("**/api/v1/projects/*/revisions?*");
    await expect(saveStatus(page)).toHaveText(/^Saved \d/, { timeout: 15_000 });
  });

  test("an ended session keeps the edits; after signing in the save completes (edge case)", async ({
    page,
  }) => {
    const email = await signUp(page);
    await newProject(page, "Session");
    // The next save and the renewal both find the session gone.
    const expired = {
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({
        code: "SESSION_EXPIRED",
        message: "Your session has ended. Sign in again.",
        correlationId: "e2e",
      }),
    };
    await page.route("**/api/v1/projects/*/revisions?*", (route) => route.fulfill(expired));
    await page.route("**/api/v1/auth/refresh", (route) => route.fulfill(expired));
    await addTable(page, "kept_edit");
    const dialog = page.getByRole("dialog", { name: "Sign in to keep saving" });
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    // The modal hides the canvas from the accessibility tree; the edit is checked after reload.
    await page.unroute("**/api/v1/projects/*/revisions?*");
    await page.unroute("**/api/v1/auth/refresh");
    await dialog.getByLabel("Email").fill(email);
    await dialog.getByLabel("Password").fill("a long and unusual passphrase");
    await dialog.getByRole("button", { name: "Sign in" }).click();
    await waitSaved(page);
    await page.reload();
    await expect(tableOnCanvas(page, "kept_edit")).toBeVisible();
  });

  test("an archived project opened from its link is read-only (edge case)", async ({ page }) => {
    const email = await signUp(page);
    const url = await newProject(page, "Old");
    await toDashboard(page, email);
    await page.getByRole("tabpanel").getByRole("button", { name: "Actions for Old" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Archive" }).click();
    await page.goto(url);
    await expect(page.getByRole("region", { name: "Archived project" })).toContainText(
      "This project is archived and read-only.",
    );
    await expect(saveStatus(page)).toHaveText("Archived — read-only");
    await expectNoA11yViolations(page);
    await page.getByRole("button", { name: "Restore to list" }).click();
    await expect(page.getByRole("region", { name: "Archived project" })).toHaveCount(0);
    await addTable(page, "now_editable");
    await waitSaved(page);
  });

  test("a model with validation errors autosaves and reopens with its issues (FR-027)", async ({
    page,
  }) => {
    await signUp(page);
    await newProject(page, "Invalid");
    // A table without columns or a primary key has validation errors.
    await addTable(page, "no_key");
    await waitSaved(page);
    await page.reload();
    await expect(tableOnCanvas(page, "no_key")).toBeVisible();
    await expect(page.getByRole("banner")).toContainText(/error/i);
  });
});
