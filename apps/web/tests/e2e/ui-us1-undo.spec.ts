/**
 * T015 (feature 006; US1 AS1 – AS6, SC-006): undo and redo every model change.
 *
 * Starts from an opened file (opening clears the history), makes a sequence of different changes,
 * undoes them all and saves: the file equals the one opened. Redoing them all and saving gives the
 * file saved before undoing. The viewport isn't compared: undo keeps the current view (FR-087).
 * The archived-project case (read-only refuses undo) needs the stack and runs with the @stack
 * suites (mvp2-us4-us6.spec.ts covers read-only editing).
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { installFsAccessFake, savedFiles, stageFile } from "./support/fsAccessFake";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const nodes = (page: Page) => canvas(page).locator("[data-table-id]");
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const undoButton = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const redoButton = (page: Page) => page.getByRole("button", { name: "Redo", exact: true });
const mod = process.platform === "darwin" ? "Meta" : "Control";

async function createTable(page: Page, name: string, columns: string[], pk: string[] = []) {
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
  }
  for (const column of pk) {
    await properties(page)
      .getByRole("combobox", { name: "Add column to primary key" })
      .selectOption(column);
  }
}

/** The parts of a saved file that undo must restore exactly. */
const content = (text: string) => {
  const json = JSON.parse(text) as { schema: unknown; layout: { tables: unknown } };
  return { schema: json.schema, tables: json.layout.tables };
};

async function save(page: Page, name: string) {
  await page.keyboard.press(`${mod}+S`);
  await expect(page.getByRole("banner")).not.toContainText("Unsaved changes");
  return content((await savedFiles(page))[name] as string);
}

/** Presses the shortcut until the button is disabled (the history is used up). */
async function exhaust(page: Page, keys: string, button: ReturnType<typeof undoButton>) {
  for (let i = 0; i < 60 && (await button.isEnabled()); i++) {
    await canvas(page).focus();
    await page.keyboard.press(keys);
  }
  await expect(button).toBeDisabled();
}

test.beforeEach(async ({ page }) => {
  await installFsAccessFake(page);
  await page.goto("/");
  await createTable(page, "customer", ["id"], ["id"]);
  await page.keyboard.press(`${mod}+S`);
  const start = (await savedFiles(page))["untitled.schemaforge.json"] as string;
  await page.reload();
  await stageFile(page, "shop.schemaforge.json", start);
  await page.getByRole("banner").getByRole("button", { name: "Open" }).click();
  await expect(nodes(page)).toHaveCount(1);
});

test("undo all returns to the opened file, and redo all to the last change", async ({ page }) => {
  const start = content((await savedFiles(page))["shop.schemaforge.json"] as string);
  await expect(undoButton(page)).toBeDisabled();
  await expectNoA11yViolations(page);

  // Add a table with columns, a rename and a primary key.
  await createTable(page, "orders", ["id", "customer_id", "note"], ["id"]);
  // A relationship.
  await node(page, "orders").click();
  await node(page, "orders").press("r");
  const dialog = page.getByRole("dialog", { name: "Create relationship" });
  await dialog.getByRole("combobox", { name: "Parent table" }).selectOption({ label: "customer" });
  await dialog.getByRole("button", { name: "Create relationship" }).click();
  await expect(canvas(page).locator("[data-relationship]")).toHaveCount(1);
  // A move.
  await node(page, "orders").focus();
  await node(page, "orders").press("Shift+ArrowRight");
  // A deleted column.
  await node(page, "orders").click();
  await properties(page).getByRole("button", { name: "Delete column note" }).click();

  const end = await save(page, "shop.schemaforge.json");
  expect(end).not.toEqual(start);
  await expect(undoButton(page)).toBeEnabled();
  await expectNoA11yViolations(page);

  await exhaust(page, `${mod}+Z`, undoButton(page));
  await expect(nodes(page)).toHaveCount(1);
  expect(await save(page, "shop.schemaforge.json")).toEqual(start);

  await exhaust(page, `${mod}+Shift+Z`, redoButton(page));
  await expect(nodes(page)).toHaveCount(2);
  expect(await save(page, "shop.schemaforge.json")).toEqual(end);
});

test("Ctrl+Z in a text field undoes the typing, not the model", async ({ page }) => {
  await tools(page).getByRole("button", { name: "Table" }).click();
  await expect(nodes(page)).toHaveCount(2);
  const field = properties(page).getByRole("textbox", { name: "Table name" });
  await field.click();
  await field.press("End");
  await page.keyboard.type("x");
  await page.keyboard.press(`${mod}+Z`);
  await expect(nodes(page)).toHaveCount(2);
  await expect(undoButton(page)).toBeEnabled();
});

test("the buttons undo and redo, and announce it", async ({ page }) => {
  await tools(page).getByRole("button", { name: "Table" }).click();
  await expect(nodes(page)).toHaveCount(2);
  await undoButton(page).click();
  await expect(nodes(page)).toHaveCount(1);
  await expect(page.getByTestId("history-announcement")).toHaveText(/^Undid: add table /);
  await redoButton(page).click();
  await expect(nodes(page)).toHaveCount(2);
  await expect(page.getByTestId("history-announcement")).toHaveText(/^Redid: add table /);
});
