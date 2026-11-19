/**
 * T059 — US-2 "Create relationships with derived cardinality", acceptance scenarios 1–7, through
 * the relationship form (R) and handle-to-handle drag (FR-040–FR-054, SC-006). Each scenario ends
 * with an axe-core WCAG A/AA scan.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { chooseType } from "./support/editing";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Create relationship" });
const edges = (page: Page) => canvas(page).locator("[data-relationship]");

/** Child-column options read "<name> (<type>)"; select the one for `name`. */
async function selectColumn(select: Locator, name: string) {
  const value = await select.evaluate(
    (el, prefix) =>
      [...(el as HTMLSelectElement).options].find((o) => o.text.startsWith(prefix))?.value ?? "",
    `${name} (`,
  );
  await select.selectOption(value);
}

async function createTable(
  page: Page,
  name: string,
  columns: Array<[string, string]>,
  pk?: string,
) {
  await tools(page).getByRole("button", { name: "Table" }).click();
  const tableName = properties(page).getByRole("textbox", { name: "Table name" });
  await tableName.fill(name);
  await tableName.press("Enter");
  for (const [column, type] of columns) {
    await properties(page).getByRole("button", { name: "Add column" }).click();
    const group = properties(page)
      .getByRole("group", { name: /^Column column_\d+$/ })
      .last();
    const field = group.getByRole("textbox", { name: "Name" });
    await field.fill(column);
    await field.press("Enter");
    await chooseType(
      properties(page)
        .getByRole("group", { name: `Column ${column}` })
        .getByRole("combobox", { name: "Type" }),
      type,
    );
  }
  if (pk)
    await properties(page)
      .getByRole("combobox", { name: "Add column to primary key" })
      .selectOption(pk);
}

async function select(page: Page, table: string) {
  await node(page, table).click();
}

/** customer(id PK) and orders(id PK, customer_id) — orders is left selected. */
async function customerOrders(page: Page, customerIdType = "bigint") {
  await createTable(page, "customer", [["id", customerIdType]], "id");
  await createTable(
    page,
    "orders",
    [
      ["id", "bigint"],
      ["customer_id", "bigint"],
    ],
    "id",
  );
}

/** Opens the form with R from the focused canvas table and links child → parent key. */
async function relateWithForm(
  page: Page,
  child: string,
  parent: string,
  childColumn: string,
  parentColumn = "id",
) {
  await select(page, child);
  await node(page, child).press("r");
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("combobox", { name: "Child table" })).toHaveValue(/.+/);
  await dialog(page)
    .getByRole("combobox", { name: "Parent table" })
    .selectOption({ label: parent });
  await selectColumn(
    dialog(page).getByRole("combobox", { name: `Child column for ${parentColumn}` }),
    childColumn,
  );
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("1 — a foreign key to the primary key draws a one-to-many edge (form via R)", async ({
  page,
}) => {
  await customerOrders(page);
  await relateWithForm(page, "orders", "customer", "customer_id");
  await expectNoA11yViolations(page);
  await dialog(page).getByRole("button", { name: "Create relationship" }).click();

  await expect(dialog(page)).toHaveCount(0);
  await expect(edges(page)).toHaveCount(1);
  await expect(edges(page).first()).toHaveAttribute("data-cardinality", "ONE_TO_MANY");
  await expect(
    properties(page).getByRole("group", {
      name: "orders.customer_id references customer.id, one-to-many, optional",
    }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("1b — dragging from one table's handle to another opens the same form, prefilled", async ({
  page,
}) => {
  await customerOrders(page);
  await node(page, "orders")
    .locator("[data-handle='source']")
    .dragTo(node(page, "customer").locator("[data-handle='target']"));
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("combobox", { name: "Child table" })).toHaveText(/orders/);
  await expect(dialog(page).getByRole("combobox", { name: "Parent table" })).toHaveValue(/^tbl_/);
  await selectColumn(
    dialog(page).getByRole("combobox", { name: "Child column for id" }),
    "customer_id",
  );
  await dialog(page).getByRole("button", { name: "Create relationship" }).click();
  await expect(edges(page)).toHaveCount(1);
});

test("2 — a unique constraint on the child column turns the edge one-to-one immediately", async ({
  page,
}) => {
  await customerOrders(page);
  await relateWithForm(page, "orders", "customer", "customer_id");
  await dialog(page).getByRole("button", { name: "Create relationship" }).click();
  await select(page, "orders");
  await properties(page)
    .getByRole("combobox", { name: "Add unique constraint on" })
    .selectOption("customer_id");
  await expect(edges(page).first()).toHaveAttribute("data-cardinality", "ONE_TO_ONE");
  await expectNoA11yViolations(page);
});

test("3 — the parent end is optional for a nullable FK column and mandatory when NOT NULL", async ({
  page,
}) => {
  await customerOrders(page);
  await relateWithForm(page, "orders", "customer", "customer_id");
  await dialog(page).getByRole("button", { name: "Create relationship" }).click();
  await expect(edges(page).first()).toHaveAttribute("data-optionality", "OPTIONAL");
  await select(page, "orders");
  await properties(page)
    .getByRole("group", { name: "Column customer_id" })
    .getByRole("checkbox", { name: "Nullable" })
    .uncheck();
  await expect(edges(page).first()).toHaveAttribute("data-optionality", "MANDATORY");
  await expectNoA11yViolations(page);
});

test("4 — incompatible column types block creation with an explanation", async ({ page }) => {
  await customerOrders(page, "integer");
  await select(page, "orders");
  await chooseType(
    properties(page)
      .getByRole("group", { name: "Column customer_id" })
      .getByRole("combobox", { name: "Type" }),
    "text",
  );
  await relateWithForm(page, "orders", "customer", "customer_id");
  await expect(dialog(page).getByRole("alert")).toContainText(/incompatible/i);
  await expect(dialog(page).getByRole("button", { name: "Create relationship" })).toBeDisabled();
  await expectNoA11yViolations(page);
});

test("5 — a parent without a primary key, unique constraint, or unique index cannot be referenced", async ({
  page,
}) => {
  await createTable(page, "tag", [["label", "text"]]);
  await createTable(
    page,
    "post",
    [
      ["id", "bigint"],
      ["tag_label", "text"],
    ],
    "id",
  );
  await select(page, "post");
  await node(page, "post").press("r");
  await dialog(page).getByRole("combobox", { name: "Parent table" }).selectOption({ label: "tag" });
  await expect(dialog(page).getByRole("alert")).toContainText(
    /primary key, a unique constraint, or a unique index/i,
  );
  await expect(dialog(page).getByRole("button", { name: "Create relationship" })).toBeDisabled();
  await expectNoA11yViolations(page);
});

test("6 — ON DELETE CASCADE and ON UPDATE NO ACTION are shown and editable in Properties", async ({
  page,
}) => {
  await customerOrders(page);
  await relateWithForm(page, "orders", "customer", "customer_id");
  await dialog(page).getByRole("combobox", { name: "On delete" }).selectOption("CASCADE");
  await dialog(page).getByRole("button", { name: "Create relationship" }).click();
  await select(page, "orders");
  const relationship = properties(page).getByRole("group", {
    name: /^orders\.customer_id references customer\.id/,
  });
  await expect(relationship.getByRole("combobox", { name: "On delete" })).toHaveValue("CASCADE");
  await expect(relationship.getByRole("combobox", { name: "On update" })).toHaveValue("NO ACTION");
  await relationship.getByRole("combobox", { name: "On update" }).selectOption("RESTRICT");
  await expect(relationship.getByRole("combobox", { name: "On update" })).toHaveValue("RESTRICT");
  await expectNoA11yViolations(page);
});

test("7 — there is no direct many-to-many; a junction table shows two one-to-many edges", async ({
  page,
}) => {
  await createTable(page, "orders", [["id", "bigint"]], "id");
  await createTable(page, "product", [["id", "bigint"]], "id");
  await createTable(page, "order_product", [
    ["order_id", "bigint"],
    ["product_id", "bigint"],
  ]);
  await relateWithForm(page, "order_product", "orders", "order_id");
  await expect(dialog(page).getByText(/many-to-many/i)).toContainText(/junction table/i);
  await expect(dialog(page).getByRole("option", { name: /many-to-many/i })).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Create relationship" }).click();
  await relateWithForm(page, "order_product", "product", "product_id");
  await dialog(page).getByRole("button", { name: "Create relationship" }).click();

  await expect(edges(page)).toHaveCount(2);
  for (const edge of await edges(page).all()) {
    await expect(edge).toHaveAttribute("data-cardinality", "ONE_TO_MANY");
  }
  await expectNoA11yViolations(page);
});
