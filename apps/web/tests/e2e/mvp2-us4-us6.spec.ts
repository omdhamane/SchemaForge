/**
 * T084, T089, T091 — US4 revisions, US5 isolation and US6 local files against the whole stack
 * (FR-030, FR-031, FR-040, FR-053; @stack).
 */
import { expect, test } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import {
  PASSWORD,
  addTable,
  newProject,
  saveStatus,
  signUp,
  tableOnCanvas,
} from "./support/accounts";
import { installFsAccessFake, savedFiles, stageFile } from "./support/fsAccessFake";

const mod = process.platform === "darwin" ? "Meta" : "Control";

test.describe("US4 revisions @stack", () => {
  test("list revisions newest first and restore an earlier one after confirming (AS1 – AS4)", async ({
    page,
  }) => {
    await signUp(page);
    await newProject(page, "History");
    await addTable(page, "first");
    await page.keyboard.press(`${mod}+S`);
    await expect(saveStatus(page)).toHaveText(/^Saved \d/, { timeout: 10_000 });
    await addTable(page, "second");
    await page.keyboard.press(`${mod}+S`);
    await expect(saveStatus(page)).toHaveText(/^Saved \d/, { timeout: 10_000 });

    await page.getByRole("banner").getByRole("button", { name: "History" }).click();
    const panel = page.getByRole("dialog", { name: "Revision history" });
    const items = panel.getByRole("listitem");
    await expect(items).toHaveCount(3);
    await expect(items.first()).toContainText("Revision 3");
    await expect(items.last()).toContainText("Revision 1Created");
    await expectNoA11yViolations(page);

    // Cancel changes nothing (AS3).
    await panel.getByRole("button", { name: "Restore revision 2" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(items).toHaveCount(3);

    // Restore revision 2: a new revision 4 with its content (AS2).
    await panel.getByRole("button", { name: "Restore revision 2" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Restore revision 2?" });
    await expect(confirm).toContainText("nothing is deleted");
    await expectNoA11yViolations(page);
    await confirm.getByRole("button", { name: "Restore" }).click();
    await expect(items).toHaveCount(4);
    await expect(items.first()).toContainText("Restored from 2");
    await page.keyboard.press("Escape");
    await expect(tableOnCanvas(page, "first")).toBeVisible();
    await expect(tableOnCanvas(page, "second")).toHaveCount(0);
  });
});

test.describe("US5 isolation @stack", () => {
  test("another user's project link says 'Project not found' and changes nothing (AS1)", async ({
    browser,
  }) => {
    const ana = await browser.newContext();
    const anaPage = await ana.newPage();
    await signUp(anaPage);
    const url = await newProject(anaPage, "Private");
    await addTable(anaPage, "secret");
    await expect(saveStatus(anaPage)).toHaveText(/^Saved \d/, { timeout: 10_000 });

    const ben = await browser.newContext();
    const benPage = await ben.newPage();
    // Signed out, the link asks for sign-in first.
    await benPage.goto(url);
    await expect(benPage.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    await benPage.getByRole("link", { name: "Create one" }).click();
    const benEmail = `ben-${crypto.randomUUID()}@example.com`;
    await benPage.getByLabel("Email").fill(benEmail);
    await benPage.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await benPage.getByRole("button", { name: "Create account" }).click();
    await expect(benPage.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
    await benPage.goto(url);
    await expect(
      benPage.getByRole("heading", { level: 1, name: "Project not found" }),
    ).toBeVisible();
    await expect(benPage.getByText("secret")).toHaveCount(0);

    await anaPage.goto("/");
    await expect(
      anaPage.getByRole("tabpanel").getByRole("link", { name: "Private" }),
    ).toBeVisible();
    await ana.close();
    await ben.close();
  });
});

test.describe("US6 local files, signed in @stack", () => {
  test("signed in, the editor still saves and opens local files (AS1, SC-008)", async ({
    page,
  }) => {
    await installFsAccessFake(page);
    await signUp(page);
    await page.getByRole("button", { name: /Open local file/ }).click();
    await expect(page).toHaveURL(/\/editor$/);
    await addTable(page, "local_table");
    await page.keyboard.press(`${mod}+S`);
    await expect
      .poll(async () => Object.keys(await savedFiles(page)))
      .toContain("untitled.schemaforge.json");
    const saved = (await savedFiles(page))["untitled.schemaforge.json"]!;
    expect(saved).toContain("local_table");
    await stageFile(page, "again.schemaforge.json", saved);
    await page.keyboard.press(`${mod}+O`);
    await expect(page.getByRole("banner")).toContainText("again.schemaforge.json");
    await expect(tableOnCanvas(page, "local_table")).toBeVisible();
  });

  test("Save to file from a server project writes a file and leaves the project unchanged (AS2)", async ({
    page,
  }) => {
    await installFsAccessFake(page);
    await signUp(page);
    await newProject(page, "Exported");
    await addTable(page, "exported_table");
    await expect(saveStatus(page)).toHaveText(/^Saved \d/, { timeout: 10_000 });
    await page.getByRole("button", { name: "File menu" }).click();
    await page.getByRole("menuitem", { name: "Save to file…" }).click();
    await expect
      .poll(async () => Object.keys(await savedFiles(page)))
      .toContain("Exported.schemaforge.json");
    await page.getByRole("banner").getByRole("button", { name: "History" }).click();
    await expect(
      page.getByRole("dialog", { name: "Revision history" }).getByRole("listitem"),
    ).toHaveCount(2);
  });
});
