/**
 * T102 — cross-cutting accessibility checks (FR-091, SC-007, WCAG 2.2 AA): axe scans of the empty
 * editor, the populated editor, the issues panel and every dialog; visible focus indicators;
 * severity shown with text and icon, never color alone; focus returns to the invoking element when
 * a dialog closes. Automated checks cover only part of WCAG; manual review is recorded in T105.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { installFsAccessFake, stageFile } from "./support/fsAccessFake";
import { openFixture, sqlDialog, sqlText } from "./support/sqlExport";
import { chooseType } from "./support/editing";

const mod = process.platform === "darwin" ? "Meta" : "Control";
const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const header = (page: Page) => page.getByRole("banner");
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const issues = (page: Page) =>
  page.getByRole("region", { name: "Issues" }).getByRole("list", { name: "Validation issues" });

async function createTable(page: Page, name: string, columns: string[], pk?: string) {
  await tools(page).getByRole("button", { name: "Table" }).click();
  const tableName = properties(page).getByRole("textbox", { name: "Table name" });
  await tableName.fill(name);
  await tableName.press("Enter");
  for (const column of columns) {
    await properties(page).getByRole("button", { name: "Add column" }).click();
    const field = properties(page)
      .getByRole("group", { name: /^Column column_\d+$/ })
      .last()
      .getByRole("textbox", { name: "Name" });
    await field.fill(column);
    await field.press("Enter");
    await chooseType(
      properties(page)
        .getByRole("group", { name: `Column ${column}` })
        .getByRole("combobox", { name: "Type" }),
      "bigint",
    );
  }
  if (pk)
    await properties(page)
      .getByRole("combobox", { name: "Add column to primary key" })
      .selectOption(pk);
}

/** customer(id PK) ← orders(customer_id), orders without a primary key (warning SF-V012). */
async function populate(page: Page) {
  await createTable(page, "customer", ["id"], "id");
  await createTable(page, "orders", ["customer_id"]);
  await node(page, "orders").press("r");
  const dialog = page.getByRole("dialog", { name: "Create relationship" });
  await dialog.getByRole("combobox", { name: "Parent table" }).selectOption({ label: "customer" });
  await dialog.getByRole("button", { name: "Create relationship" }).click();
  await expect(canvas(page).locator("[data-relationship]")).toHaveCount(1);
}

/** The focused element draws a solid outline of at least 2 px in a non-transparent color. */
async function expectVisibleFocus(target: Locator) {
  await expect(target).toBeFocused();
  const style = await target.evaluate((el) => {
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor };
  });
  expect(style.style, "outline style").not.toBe("none");
  expect(style.width, "outline width").toBeGreaterThanOrEqual(2);
  expect(style.color, "outline color").not.toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
}

// Building a model and running several axe scans takes over 30 s in Firefox under full parallel load.
test.describe.configure({ timeout: 60_000 });

test.beforeEach(async ({ page }) => {
  await installFsAccessFake(page);
  await page.goto("/");
});

test("the empty editor has no WCAG A/AA violations", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "SchemaForge" })).toBeVisible();
  await expectNoA11yViolations(page);
});

test("the populated editor and the issues panel have no violations; severity is never color alone", async ({
  page,
}) => {
  await populate(page);
  await expectNoA11yViolations(page);

  await page.keyboard.press(`${mod}+Shift+M`);
  const items = issues(page).locator("[data-issue-index]");
  await expect(items.first()).toBeFocused();
  await expectNoA11yViolations(page);
  // Each issue starts with its text label (the icon is decorative).
  for (const item of await items.all()) await expect(item).toContainText(/^(Error|Warning)/);
  await expect(header(page).getByRole("button", { name: /^Validation:/ })).toHaveAccessibleName(
    /warning|error/i,
  );

  // Activating the issue marks the table with an icon and a text label, not only a colored ring.
  await page.keyboard.press("Enter");
  await expect(node(page, "orders").getByText("Warning", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);
});

test("keyboard focus is always visible", async ({ page }) => {
  await populate(page);
  // Header button, reached by keyboard.
  await page.keyboard.press("F6");
  while (!(await header(page).evaluate((el) => el.contains(document.activeElement))))
    await page.keyboard.press("F6");
  await page.keyboard.press("Tab");
  // The first control in the header is the home link (the logo), then Help on the right
  // (feature 006: help first among the right-hand controls, WCAG 3.2.6).
  await expectVisibleFocus(header(page).getByRole("link", { name: "SchemaForge home" }));
  await page.keyboard.press("Tab");
  await expectVisibleFocus(header(page).getByRole("button", { name: "Keyboard shortcuts" }));

  // Canvas table (roving tab stop).
  while (!(await canvas(page).evaluate((el) => el.contains(document.activeElement))))
    await page.keyboard.press("F6");
  await page.keyboard.press("Home");
  await expectVisibleFocus(node(page, "customer"));

  // Modeling Tools: the collapse toggle comes first (feature 009), then the tool buttons.
  await page.keyboard.press("Shift+F6");
  await page.keyboard.press("Tab");
  await expectVisibleFocus(tools(page).getByRole("button", { name: "Collapse Modeling Tools" }));
  await page.keyboard.press("Tab");
  await expectVisibleFocus(tools(page).getByRole("button", { name: "Table" }));

  // Issue in the issues panel.
  await page.keyboard.press(`${mod}+Shift+M`);
  await expectVisibleFocus(issues(page).locator("[data-issue-index]").first());
});

test.describe("dialogs: no violations, and focus returns to where it was", () => {
  test.beforeEach(async ({ page }) => {
    await populate(page);
    // Feature 006 (FR-024) selects the new relationship, and Delete prefers a selected
    // relationship: select the table, as a user would before deleting it.
    await node(page, "orders").click();
    await node(page, "orders").focus();
  });

  const cases: Array<{
    name: string;
    open(page: Page): Promise<void>;
    dialog(page: Page): Locator;
  }> = [
    {
      name: "create relationship",
      open: (page) => page.keyboard.press("r"),
      dialog: (page) => page.getByRole("dialog", { name: "Create relationship" }),
    },
    {
      name: "delete confirmation",
      open: (page) => page.keyboard.press("Delete"),
      dialog: (page) => page.getByRole("alertdialog", { name: /Delete table orders/ }),
    },
    {
      name: "unsaved changes",
      open: (page) => page.keyboard.press(`${mod}+Alt+N`),
      dialog: (page) => page.getByRole("alertdialog"),
    },
    {
      name: "keyboard shortcuts",
      open: (page) => page.keyboard.press("?"),
      dialog: (page) => page.getByRole("dialog", { name: "Keyboard shortcuts" }),
    },
    {
      name: "command palette",
      open: (page) => page.keyboard.press(`${mod}+K`),
      dialog: (page) => page.getByRole("dialog", { name: "Command palette" }),
    },
  ];

  for (const { name, open, dialog } of cases) {
    test(name, async ({ page }) => {
      await open(page);
      await expect(dialog(page)).toBeVisible();
      await expectNoA11yViolations(page);
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toBeHidden();
      await expect(node(page, "orders")).toBeFocused();
    });
  }

  test("message (file cannot be opened)", async ({ page }) => {
    // Opening is guarded by the unsaved-changes question; save first so it opens directly.
    await page.keyboard.press(`${mod}+S`);
    await expect(header(page)).not.toContainText(/unsaved changes/i);
    await node(page, "orders").focus();
    await stageFile(page, "broken.json", "{");
    await page.keyboard.press(`${mod}+O`);
    const message = page.getByRole("alertdialog", { name: /broken\.json/ });
    await expect(message).toBeVisible();
    await expectNoA11yViolations(page);
    await page.keyboard.press("Escape");
    await expect(message).toBeHidden();
    await expect(node(page, "orders")).toBeFocused();
  });
});

// Feature 003 (T056): the "Generate SQL" dialog with a script, against the real services.
test.describe("@services Generate SQL dialog", () => {
  test("has no violations and returns focus to the header button", async ({ page }) => {
    await openFixture(page, "valid", "junction-table");
    const button = header(page).getByRole("button", { name: "Generate SQL" });
    await button.click();
    await expect(sqlText(page)).toHaveValue(/CREATE TABLE/);
    await expectNoA11yViolations(page);
    await page.keyboard.press("Escape");
    await expect(sqlDialog(page)).toBeHidden();
    await expect(button).toBeFocused();
  });
});
