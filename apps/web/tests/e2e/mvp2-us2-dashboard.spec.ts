/**
 * T060 — US2 acceptance scenarios 1 – 7 against the whole stack (FR-010 – FR-017; @stack).
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { addTable, newProject, saveStatus, signUp, toDashboard } from "./support/accounts";
import { installFsAccessFake, stageFile } from "./support/fsAccessFake";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MINIMAL = readFileSync(
  fileURLToPath(
    new URL(
      "../../../../packages/contracts/fixtures/canonical-schema/v1/valid/minimal.json",
      import.meta.url,
    ),
  ),
  "utf8",
);

/**
 * The project cards of the current view (feature 006: the same project can also appear under
 * "Recent" and in the "Continue" card, so links are looked up in the tab panel).
 */
const grid = (page: Page) => page.getByRole("tabpanel");

/** A project's open actions menu, by the project's exact name (another may still be closing). */
const actions = (page: Page, name: string) =>
  page.getByRole("menu", { name: `Actions for ${name}`, exact: true });

test.describe("US2 dashboard @stack", () => {
  test("empty dashboard: quick actions and the empty state, nothing of anyone else (AS1)", async ({
    page,
  }) => {
    await signUp(page);
    // Feature 006: the empty state is a heading and a sentence.
    await expect(page.getByRole("heading", { name: "No projects yet" })).toBeVisible();
    await expect(page.getByText("Create one or import a file.")).toBeVisible();
    for (const name of [/New project/, /Open local file/, /Import file/]) {
      await expect(page.getByRole("button", { name })).toBeVisible();
    }
    await expectNoA11yViolations(page);
  });

  test("create, rename, duplicate, archive and restore, search, open (AS2 – AS6)", async ({
    page,
  }) => {
    const email = await signUp(page);
    await newProject(page, "Shop");
    await addTable(page, "customer");
    await expect(saveStatus(page)).toHaveText(/Saved \d/, { timeout: 10_000 });
    await toDashboard(page, email);

    await expect(grid(page).getByRole("link", { name: "Shop" })).toBeVisible();
    await expectNoA11yViolations(page);

    // Rename (AS3).
    await grid(page).getByRole("button", { name: "Actions for Shop" }).click();
    await actions(page, "Shop").getByRole("menuitem", { name: "Rename" }).click();
    const rename = page.getByRole("dialog", { name: "Rename project" });
    await expect(rename).toBeVisible();
    // The actions menu fades out; axe would otherwise see its half-transparent items.
    await expect(page.locator(`[role="menu"]`)).toHaveCount(0);
    await expectNoA11yViolations(page);
    await rename.getByLabel("Project name").fill("Store");
    await rename.getByRole("button", { name: "Rename" }).click();
    await expect(grid(page).getByRole("link", { name: "Store", exact: true })).toBeVisible();

    // Duplicate (AS4): "<name> (copy)" with the same model.
    await grid(page).getByRole("button", { name: "Actions for Store" }).click();
    await actions(page, "Store").getByRole("menuitem", { name: "Duplicate" }).click();
    await expect(grid(page).getByRole("link", { name: "Store (copy)" })).toBeVisible();
    // Let that menu finish closing, so only the next one is open.
    await expect(page.locator(`[role="menu"]`)).toHaveCount(0);

    // Archive the copy (AS5); it moves to Archived and can be restored.
    await grid(page).getByRole("button", { name: "Actions for Store (copy)" }).click();
    await actions(page, "Store (copy)").getByRole("menuitem", { name: "Archive" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Archive" }).click();
    await expect(grid(page).getByRole("link", { name: "Store (copy)" })).toHaveCount(0);
    await page.getByRole("tab", { name: "Archived" }).click();
    await expect(grid(page).getByRole("link", { name: "Store (copy)" })).toBeVisible();
    await expectNoA11yViolations(page);
    await grid(page).getByRole("button", { name: "Actions for Store (copy)" }).click();
    await actions(page, "Store (copy)").getByRole("menuitem", { name: "Restore to list" }).click();
    await expect(grid(page).getByRole("link", { name: "Store (copy)" })).toHaveCount(0);
    await page.getByRole("tab", { name: "Projects" }).click();
    await expect(grid(page).getByRole("link", { name: "Store (copy)" })).toBeVisible();

    // Search ignores case (AS6).
    await page.getByLabel("Search projects").fill("COPY");
    await expect(grid(page).getByRole("link")).toHaveText(["Store (copy)"]);
    await page.getByLabel("Search projects").fill("");

    // Open: the editor shows the saved model.
    await grid(page).getByRole("link", { name: "Store (copy)" }).click();
    await expect(
      page
        .getByRole("main", { name: "Schema canvas" })
        .getByRole("group", { name: /^Table customer,/ }),
    ).toBeVisible();
    await expect(page).toHaveTitle("Store (copy) — SchemaForge");
  });

  test("import a local file as a new project, with the MVP 1 file checks (AS7)", async ({
    page,
  }) => {
    await installFsAccessFake(page);
    await signUp(page);
    await stageFile(page, "orders.schemaforge.json", MINIMAL);
    await page.getByRole("button", { name: /Import file/ }).click();
    const dialog = page.getByRole("dialog", { name: "Import file" });
    await expect(dialog.getByLabel("Project name")).toHaveValue("orders");
    await dialog.getByRole("button", { name: "Import" }).click();
    await expect(page).toHaveURL(/\/projects\//);
    await expect(
      page
        .getByRole("main", { name: "Schema canvas" })
        .getByRole("group", { name: /^Table customer,/ }),
    ).toBeVisible();

    // A file the editor refuses creates nothing.
    await page.goto("/");
    await stageFile(page, "broken.json", "{ not json");
    await page.getByRole("button", { name: /Import file/ }).click();
    await expect(page.getByText(/Cannot import broken\.json/)).toBeVisible();
    // Exactly one project, "orders": counted in the project grid (feature 006 adds the header
    // links and the "Continue …" card to the page).
    await expect(
      page.getByRole("list", { name: "Projects", exact: true }).getByRole("link"),
    ).toHaveText(["orders"]);
  });
});
