/**
 * T041 — US-1 "Design tables and columns on a canvas", acceptance scenarios 1–7
 * (FR-010–FR-037, FR-091). Every scenario ends with an axe-core WCAG A/AA scan.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { chooseType } from "./support/editing";

const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string | RegExp) =>
  canvas(page).getByRole("group", {
    name: typeof name === "string" ? new RegExp(`^Table ${name},`) : name,
  });
const columnGroup = (page: Page, name: string) =>
  properties(page).getByRole("group", { name: `Column ${name}` });

async function createTable(page: Page, name?: string): Promise<void> {
  await page
    .getByRole("complementary", { name: "Modeling Tools" })
    .getByRole("button", { name: "Table" })
    .click();
  if (name) await rename(page, name);
}

async function rename(page: Page, name: string): Promise<void> {
  const field = properties(page).getByRole("textbox", { name: "Table name" });
  await field.fill(name);
  await field.press("Enter");
}

async function addColumn(page: Page, name: string, type?: string): Promise<Locator> {
  await properties(page).getByRole("button", { name: "Add column" }).click();
  const added = properties(page)
    .getByRole("group", { name: /^Column column_\d+$/ })
    .last();
  const nameField = added.getByRole("textbox", { name: "Name" });
  await nameField.fill(name);
  await nameField.press("Enter");
  const group = columnGroup(page, name);
  if (type) await chooseType(group.getByRole("combobox", { name: "Type" }), type);
  return group;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("1 — creating a table adds table_1 to the canvas and selects it for editing", async ({
  page,
}) => {
  await createTable(page);
  await expect(node(page, "table_1")).toBeVisible();
  const nameField = properties(page).getByRole("textbox", { name: "Table name" });
  await expect(nameField).toHaveValue("table_1");
  await expect(nameField).toBeFocused();
  await expectNoA11yViolations(page);
});

test("2 — renaming to an existing name in any case is rejected and the name is kept", async ({
  page,
}) => {
  await createTable(page, "customer");
  await createTable(page); // "table_1" is free again after the rename, so it is reused
  await expect(node(page, "table_1")).toBeVisible();
  await rename(page, "Customer");
  await expect(properties(page).getByRole("alert")).toContainText(/name already in use/i);
  await expect(node(page, "table_1")).toBeVisible();
  await expect(node(page, "Customer")).toHaveCount(0);
  await expectNoA11yViolations(page);
});

test("3 — a numeric(10,2) NOT NULL column shows its properties", async ({ page }) => {
  await createTable(page, "product");
  const price = await addColumn(page, "price", "numeric");
  await price.getByRole("spinbutton", { name: "Precision" }).fill("10");
  await price.getByRole("spinbutton", { name: "Scale" }).fill("2");
  await price.getByRole("spinbutton", { name: "Scale" }).press("Enter");
  await price.getByRole("checkbox", { name: "Nullable" }).uncheck();

  await expect(price.getByRole("spinbutton", { name: "Precision" })).toHaveValue("10");
  await expect(price.getByRole("spinbutton", { name: "Scale" })).toHaveValue("2");
  await expect(price.getByRole("checkbox", { name: "Nullable" })).not.toBeChecked();
  await expect(price.getByRole("spinbutton", { name: "Length" })).toHaveCount(0);
  await expect(node(page, "product")).toContainText("numeric(10,2)");
  await expectNoA11yViolations(page);
});

test("4 — a composite primary key keeps its order and makes both columns NOT NULL", async ({
  page,
}) => {
  await createTable(page, "order_line");
  await addColumn(page, "order_id", "bigint");
  await addColumn(page, "line_no", "integer");
  const addToPk = properties(page).getByRole("combobox", { name: "Add column to primary key" });
  await addToPk.selectOption("order_id");
  await addToPk.selectOption("line_no");

  await expect(properties(page).getByRole("list", { name: "Primary key columns" })).toHaveText(
    /order_id[\s\S]*line_no/,
  );
  for (const name of ["order_id", "line_no"]) {
    const nullable = columnGroup(page, name).getByRole("checkbox", { name: "Nullable" });
    await expect(nullable).not.toBeChecked();
    await expect(nullable).toBeDisabled();
  }
  await expect(node(page, /primary key order_id, line_no$/)).toBeVisible();
  await expectNoA11yViolations(page);
});

test("5 — an identity column disallows a default value", async ({ page }) => {
  await createTable(page, "invoice");
  const id = await addColumn(page, "id", "integer");
  await id.getByRole("checkbox", { name: "Identity" }).check();
  await expect(id.getByRole("checkbox", { name: "Identity" })).toBeChecked();
  await expect(id.getByRole("textbox", { name: "Default" })).toBeDisabled();
  await expect(id.getByRole("checkbox", { name: "Nullable" })).not.toBeChecked();
  await expectNoA11yViolations(page);
});

test("6 — deleting a table with columns asks for confirmation, then removes it", async ({
  page,
}) => {
  await createTable(page, "obsolete");
  await addColumn(page, "id", "bigint");
  await properties(page).getByRole("button", { name: "Delete table" }).click();

  const dialog = page.getByRole("alertdialog", { name: /Delete table obsolete/ });
  await expect(dialog).toBeVisible();
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Delete" }).click();

  await expect(node(page, "obsolete")).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  await expect(properties(page)).toContainText(/Select a table/);
  await expectNoA11yViolations(page);
});

test("7 — a two-column index keeps its column order and shows its derived name", async ({
  page,
}) => {
  await createTable(page, "orders");
  await addColumn(page, "customer_id", "bigint");
  await addColumn(page, "created_at", "timestamptz");
  await properties(page)
    .getByRole("combobox", { name: "Add index on" })
    .selectOption("customer_id");
  const index = properties(page).getByRole("group", { name: "Index orders_customer_id_idx" });
  await index.getByRole("combobox", { name: "Add column to index" }).selectOption("created_at");

  const renamed = properties(page).getByRole("group", {
    name: "Index orders_customer_id_created_at_idx",
  });
  await expect(renamed).toBeVisible();
  await expect(renamed.getByRole("list", { name: "Index columns" })).toHaveText(
    /customer_id[\s\S]*created_at/,
  );
  await expect(renamed.getByRole("textbox", { name: "Index name" })).toHaveAttribute(
    "placeholder",
    "orders_customer_id_created_at_idx",
  );
  await expectNoA11yViolations(page);
});
