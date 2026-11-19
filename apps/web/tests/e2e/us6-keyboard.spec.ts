/**
 * T094 — US-6 "Full keyboard operation", acceptance scenarios 1–4 and quickstart scenario 6
 * (FR-061, FR-090, FR-093, SC-007). Keyboard only: no `page.mouse`, no `click`, no programmatic
 * focus. Focus moves with Tab / F6 / arrows exactly as a user would move it; locators are used only
 * to check where focus is and what the editor shows.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { installFsAccessFake, savedFiles } from "./support/fsAccessFake";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const header = (page: Page) => page.getByRole("banner");
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const issues = (page: Page) =>
  page.getByRole("region", { name: "Issues" }).getByRole("list", { name: "Validation issues" });
const relationshipDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Create relationship" });
const mod = process.platform === "darwin" ? "Meta" : "Control";

/** Press `key` (Tab by default) until `target` has focus. */
async function moveFocusTo(page: Page, target: Locator, key = "Tab", limit = 60) {
  for (let i = 0; i < limit; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}

/** F6 until focus is inside the region, as a keyboard user would cycle editor regions. */
async function f6To(page: Page, region: Locator) {
  for (let i = 0; i < 6; i++) {
    const inside = await region
      .evaluate((el) => el.contains(document.activeElement))
      .catch(() => false);
    if (inside) return;
    await page.keyboard.press("F6");
  }
  expect(await region.evaluate((el) => el.contains(document.activeElement))).toBe(true);
}

async function typeAndCommit(page: Page, text: string) {
  await page.keyboard.press(`${mod}+A`);
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

/** Add a column from the Properties panel: Add column → name → Type (type-ahead in the list). */
async function addColumn(page: Page, name: string, type: string) {
  await moveFocusTo(page, properties(page).getByRole("button", { name: "Add column" }));
  await page.keyboard.press("Enter");
  await expect(
    properties(page)
      .getByRole("group", { name: /^Column column_\d+$/ })
      .last()
      .getByRole("textbox", { name: "Name" }),
  ).toBeFocused();
  await typeAndCommit(page, name);
  // Feature 006 (FR-018): Enter added the next column and focused it; Escape removes it,
  // untouched, and focus returns to this column's name.
  const nameField = properties(page)
    .getByRole("group", { name: `Column ${name}` })
    .getByRole("textbox", { name: "Name" });
  await expect(
    properties(page)
      .getByRole("group", { name: /^Column column_\d+$/ })
      .getByRole("textbox", { name: "Name" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(nameField).toBeFocused();
  // Feature 006 (FR-019): the type is a searchable combobox: type it, then Enter.
  const typeList = properties(page)
    .getByRole("group", { name: `Column ${name}` })
    .getByRole("combobox", { name: "Type" });
  await moveFocusTo(page, typeList);
  await page.keyboard.type(type);
  await page.keyboard.press("Enter");
  await expect(typeList).toHaveValue(type);
}

async function setPrimaryKey(page: Page, column: string) {
  const pk = properties(page).getByRole("combobox", { name: "Add column to primary key" });
  await moveFocusTo(page, pk);
  await page.keyboard.type(column);
  await expect(
    properties(page)
      .getByText(new RegExp(`^${column}$`))
      .first(),
  ).toBeVisible();
}

const numberIn = async (page: Page, label: string) =>
  Number(await properties(page).getByRole("spinbutton", { name: label }).inputValue());

test.beforeEach(async ({ page }) => {
  await installFsAccessFake(page);
  await page.goto("/");
});

test("keyboard only: two tables with keys, a relationship, move, validation focus, save", async ({
  page,
}) => {
  // Scenario 1 (control): reach Modeling Tools with F6 and activate "Table" with Enter.
  await f6To(page, tools(page));
  await moveFocusTo(page, tools(page).getByRole("button", { name: "Table" }));
  await page.keyboard.press("Enter");
  const tableName = properties(page).getByRole("textbox", { name: "Table name" });
  await expect(tableName).toBeFocused();
  await typeAndCommit(page, "customer");
  await expect(node(page, "customer")).toBeVisible();
  await addColumn(page, "id", "bigint");
  await setPrimaryKey(page, "id");

  // Scenario 1 (shortcut): from the canvas, T creates a table and focuses its name field.
  await f6To(page, canvas(page));
  await expect(node(page, "customer")).toBeFocused();
  await page.keyboard.press("t");
  await expect(tableName).toBeFocused();
  // Quickstart 6: T typed in a name field inserts a letter instead of creating a table.
  await page.keyboard.press(`${mod}+A`);
  await page.keyboard.type("T");
  await expect(tableName).toHaveValue("T");
  await expect(canvas(page).locator("[data-table-id]")).toHaveCount(2);
  await typeAndCommit(page, "orders");
  await addColumn(page, "customer_id", "bigint");

  // Scenario 2: R opens the relationship form; choose everything from lists with the keyboard.
  await f6To(page, canvas(page));
  await moveFocusTo(page, node(page, "orders"), "ArrowRight");
  await page.keyboard.press("r");
  const dialog = relationshipDialog(page);
  await expect(dialog).toBeVisible();
  const parent = dialog.getByRole("combobox", { name: "Parent table" });
  await moveFocusTo(page, parent);
  await page.keyboard.type("customer");
  await moveFocusTo(page, dialog.getByRole("button", { name: "Create relationship" }));
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(canvas(page).locator(".react-flow__edge")).toHaveCount(1);

  // Scenario 4: arrows move focus in a predictable order; the canvas is one Tab stop.
  await f6To(page, canvas(page));
  await page.keyboard.press("Home");
  await expect(node(page, "customer")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(node(page, "orders")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(node(page, "customer")).toBeFocused();
  await page.keyboard.press("End");
  await expect(node(page, "orders")).toBeFocused();
  await expect(canvas(page).locator('[tabindex="0"]')).toHaveCount(1);
  await expect(node(page, "orders")).toHaveAttribute("tabindex", "0");

  // Scenario 3: Shift+Arrow moves the table one grid step; Ctrl/Cmd+Shift+Arrow four steps.
  const x0 = await numberIn(page, "X position");
  const y0 = await numberIn(page, "Y position");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press(`${mod}+Shift+ArrowDown`);
  await expect.poll(() => numberIn(page, "X position")).toBe(x0 + 32);
  await expect.poll(() => numberIn(page, "Y position")).toBe(y0 + 64);
  await expect(node(page, "orders")).toBeFocused();

  // One Tab leaves the canvas.
  await page.keyboard.press("Tab");
  expect(await canvas(page).evaluate((el) => el.contains(document.activeElement))).toBe(false);
  await page.keyboard.press("Shift+Tab");
  await expect(node(page, "orders")).toBeFocused();

  // Validation focus: orders has no primary key (SF-V012). Ctrl/Cmd+Shift+M, then Enter.
  await page.keyboard.press(`${mod}+Shift+M`);
  const firstIssue = issues(page).locator("[data-issue-index]").first();
  await expect(firstIssue).toBeFocused();
  await expect(firstIssue).toContainText(/orders/);
  await page.keyboard.press("Enter");
  await expect(properties(page).getByRole("textbox", { name: "Table name" })).toHaveValue("orders");

  // Save. The model must be unsaved first, so the check after saving cannot pass vacuously.
  await expect(header(page)).toContainText(/unsaved changes/i);
  await page.keyboard.press(`${mod}+S`);
  await expect(header(page)).not.toContainText(/unsaved changes/i);
  await expect
    .poll(async () => (await savedFiles(page))["untitled.schemaforge.json"])
    .toBeDefined();
  const saved = (await savedFiles(page))["untitled.schemaforge.json"];
  const file = JSON.parse(saved!) as { schema: { tables: unknown[]; foreignKeys: unknown[] } };
  expect(file.schema.tables).toHaveLength(2);
  expect(file.schema.foreignKeys).toHaveLength(1);
  await expectNoA11yViolations(page);
});

test("command palette and shortcuts dialog are keyboard operable", async ({ page }) => {
  // Palette: Ctrl/Cmd+K from anywhere, type to filter, Enter runs the command.
  await page.keyboard.press(`${mod}+K`);
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await page.keyboard.type("create table");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(properties(page).getByRole("textbox", { name: "Table name" })).toBeFocused();
  await typeAndCommit(page, "customer");

  // "Go to table" moves focus to the table on the canvas.
  await page.keyboard.press(`${mod}+K`);
  await page.keyboard.type("customer");
  await expect(palette.getByRole("option", { name: /customer/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(node(page, "customer")).toBeFocused();

  // Shortcuts dialog: ? on the canvas; lists shortcuts and the single-key toggle.
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toBeVisible();
  await expect(help).toContainText("Create table");
  await expect(help).toContainText(`${mod === "Meta" ? "⌘" : "Ctrl+"}K`);
  const toggle = help.getByRole("checkbox", { name: /single-key shortcuts/i });
  await expect(toggle).toBeChecked();
  await moveFocusTo(page, toggle);
  await page.keyboard.press("Space");
  await expect(toggle).not.toBeChecked();
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(node(page, "customer")).toBeFocused();

  // With single-key shortcuts off, T on the canvas does nothing; the header help button still works.
  await page.keyboard.press("t");
  await expect(canvas(page).locator("[data-table-id]")).toHaveCount(1);
  const helpButton = header(page).getByRole("button", { name: "Keyboard shortcuts" });
  await expect(helpButton).toHaveAttribute("aria-keyshortcuts", "?");
  await f6To(page, header(page));
  await moveFocusTo(page, helpButton);
  await page.keyboard.press("Enter");
  await expect(help).toBeVisible();
});
