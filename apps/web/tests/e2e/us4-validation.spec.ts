/**
 * T080 — US-4 "Live validation with click-to-focus", scenarios 1–4 and the independent test
 * (FR-070–FR-073, SC-008). Each scenario ends with an axe-core WCAG A/AA scan.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { chooseType } from "./support/editing";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const header = (page: Page) => page.getByRole("banner");
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const badge = (page: Page) => header(page).getByRole("button", { name: /^Validation:/ });
const issues = (page: Page) =>
  page.getByRole("region", { name: "Issues" }).getByRole("list", { name: "Validation issues" });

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
      type,
    );
  }
  if (pk)
    await properties(page)
      .getByRole("combobox", { name: "Add column to primary key" })
      .selectOption(pk);
}

async function renameColumn(page: Page, from: string, to: string) {
  const field = properties(page)
    .getByRole("group", { name: `Column ${from}` })
    .getByRole("textbox", { name: "Name" });
  await field.fill(to);
  await field.press("Enter");
}

const press = (page: Page, keys: string) =>
  page.keyboard.press(keys.replace("Mod", process.platform === "darwin" ? "Meta" : "Control"));

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("1 — a valid model shows Valid with zero errors and warnings", async ({ page }) => {
  await createTable(page, "customer", [["id", "bigint"]], "id");
  await expect(badge(page)).toHaveAccessibleName("Validation: Valid");
  await badge(page).click();
  await expect(page.getByRole("region", { name: "Issues" })).toContainText(/No issues/);
  await expectNoA11yViolations(page);
});

test("independent test — no primary key plus an empty column name gives 1 error and 1 warning", async ({
  page,
}) => {
  await createTable(page, "orders", [["id", "bigint"]]);
  await renameColumn(page, "id", "");
  await expect(badge(page)).toHaveAccessibleName("Validation: 1 error, 1 warning");
  await badge(page).click();
  await expect(issues(page).getByRole("listitem")).toHaveCount(2);
  await expect(issues(page).getByRole("listitem").first()).toContainText(/Error/);
  await expectNoA11yViolations(page);
});

test("2 — introducing an error updates the status without any validate action", async ({
  page,
}) => {
  await createTable(
    page,
    "token",
    [
      ["id", "bigint"],
      ["value", "text"],
    ],
    "id",
  );
  await expect(badge(page)).toHaveAccessibleName("Validation: Valid");
  const defaultField = properties(page)
    .getByRole("group", { name: "Column value" })
    .getByRole("textbox", { name: "Default" });
  await defaultField.fill("random()");
  await defaultField.press("Enter");
  await expect(badge(page)).toHaveAccessibleName("Validation: 1 error, 0 warnings");
  await expectNoA11yViolations(page);
});

test("3 — activating an issue by keyboard brings an off-screen table into view, selects and highlights it", async ({
  page,
}) => {
  await createTable(
    page,
    "far_away",
    [
      ["id", "bigint"],
      ["note", "text"],
    ],
    "id",
  );
  const x = properties(page).getByRole("spinbutton", { name: "X position" });
  await x.fill("4000");
  await x.press("Enter");
  await renameColumn(page, "note", "");
  await createTable(page, "nearby", [["id", "bigint"]], "id");
  await expect(node(page, "far_away")).toHaveCount(0); // culled: outside the visible canvas

  await press(page, "Mod+Shift+M");
  const item = issues(page).getByRole("button").first();
  await expect(item).toBeFocused();
  await item.press("Enter");

  await expect(node(page, "far_away")).toBeInViewport();
  await expect(properties(page).getByRole("textbox", { name: "Table name" })).toHaveValue(
    "far_away",
  );
  const column = properties(page).locator("[data-issue-highlight='error']");
  await expect(column).toHaveCount(1);
  await expect(column.getByRole("textbox", { name: "Name" })).toBeFocused();
  await expect(node(page, "far_away")).toHaveAttribute("data-issue-highlight", "error");
  await expectNoA11yViolations(page);
});

test("4 — fixing the cause removes the issue", async ({ page }) => {
  await createTable(page, "orders", [["id", "bigint"]]);
  await badge(page).click();
  await expect(issues(page).getByRole("listitem")).toHaveCount(1);
  await issues(page).getByRole("button").first().click();
  await properties(page)
    .getByRole("combobox", { name: "Add column to primary key" })
    .selectOption("id");
  await expect(badge(page)).toHaveAccessibleName("Validation: Valid");
  await expect(page.getByRole("region", { name: "Issues" })).toContainText(/No issues/);
  await expectNoA11yViolations(page);
});
