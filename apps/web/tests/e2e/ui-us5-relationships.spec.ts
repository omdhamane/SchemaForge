/**
 * T047 (feature 006; US5 AS1 – AS4, SC-006): clearer relationships and a cleaner panel.
 *
 * - Three steps, no dragging: a column's menu → "Add relationship…" → parent table → Create.
 * - Dragging between tables opens the same dialog, prefilled.
 * - The panel's summary updates; axe passes on the dialog and the panel.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { chooseType } from "./support/editing";
import { installFsAccessFake } from "./support/fsAccessFake";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Create relationship" });

async function createTable(page: Page, name: string, columns: string[], pk?: string) {
  await tools(page).getByRole("button", { name: "Add Table" }).click();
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
        .getByRole("group", { name: `Column ${column}`, exact: true })
        .getByRole("combobox", { name: "Type" }),
      "bigint",
    );
  }
  if (pk) {
    await properties(page)
      .getByRole("combobox", { name: "Add column to primary key" })
      .selectOption(pk);
  }
}

test.beforeEach(async ({ page }) => {
  await installFsAccessFake(page);
  await page.goto("/");
  await createTable(page, "customer", ["id"], "id");
  await createTable(page, "orders", ["id", "customer_id"], "id");
});

test("a foreign key from a column's menu in three steps (AS1)", async ({ page }) => {
  const summary = properties(page).getByRole("region", { name: "Table summary" });
  await expect(summary).toContainText("Relationships0");

  // 1: the column's menu, 2: "Add relationship…", 3: the parent table, then Create.
  await properties(page)
    .getByRole("button", { name: "More actions for column customer_id" })
    .click();
  await page.getByRole("menuitem", { name: "Add relationship…" }).click();
  await expect(dialog(page)).toBeVisible();
  await dialog(page)
    .getByRole("combobox", { name: "Parent table" })
    .selectOption({ label: "customer" });
  await expect(dialog(page).getByTestId("relationship-summary")).toHaveText(
    "Each orders belongs to zero or one customer; a customer can have many orders.",
  );
  await expectNoA11yViolations(page);
  await dialog(page).getByRole("button", { name: "Create relationship" }).click();

  await expect(canvas(page).locator("[data-relationship]")).toHaveCount(1);
  await expect(page.getByTestId("history-announcement")).toHaveText(
    "Relationship orders → customer created",
  );
  // The new relationship is selected in the panel.
  await expect(properties(page).getByRole("heading", { name: "Relationship" })).toBeVisible();
  await node(page, "orders").click();
  await expect(properties(page).getByRole("region", { name: "Table summary" })).toContainText(
    "Relationships1",
  );
  await expectNoA11yViolations(page);
});

test("the table menu opens the same dialog with the table as the child (AS2)", async ({ page }) => {
  // Read the ID first: the open dialog hides the canvas from the accessibility tree.
  const ordersId = await node(page, "orders").getAttribute("data-table-id");
  await node(page, "orders").getByRole("button", { name: "Actions for table orders" }).click();
  await page.getByRole("menuitem", { name: "Add relationship…" }).click();
  await expect(dialog(page).getByRole("combobox", { name: "Child table" })).toHaveValue(
    ordersId ?? "",
  );
});

test("dragging between tables opens the dialog prefilled (AS3)", async ({ page }) => {
  const source = node(page, "orders").locator('[data-handle="source"]');
  const target = node(page, "customer").locator('[data-handle="target"]');
  await source.dragTo(target);
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("combobox", { name: "Parent table" })).not.toHaveValue("");
});
