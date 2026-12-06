/**
 * Feature 009 (UI tweaks): SF-V004 ignores letter case (US1, FR-001 – FR-003), canvas tooltips
 * (US2, FR-006 – FR-008), collapsible side panels (US3, FR-010) and the smaller minimap (US4,
 * FR-009). The "Schema" wording on the dashboard (US5) is covered by the @stack dashboard specs.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { chooseType } from "./support/editing";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const badge = (page: Page) =>
  page.getByRole("banner").getByRole("button", { name: /^Validation:/ });
const tooltip = (page: Page) => page.getByRole("tooltip");

async function createTable(page: Page, name: string) {
  await tools(page).getByRole("button", { name: "Add Table" }).click();
  const tableName = properties(page).getByRole("textbox", { name: "Table name" });
  await tableName.fill(name);
  await tableName.press("Enter");
  await properties(page).getByRole("button", { name: "Add column" }).click();
  const field = properties(page)
    .getByRole("group", { name: /^Column column_\d+$/ })
    .last()
    .getByRole("textbox", { name: "Name" });
  await field.fill("id");
  await field.press("Enter");
  await chooseType(
    properties(page)
      .getByRole("group", { name: "Column id" })
      .getByRole("combobox", { name: "Type" }),
    "bigint",
  );
  await properties(page)
    .getByRole("combobox", { name: "Add column to primary key" })
    .selectOption("id");
}

async function renameTable(page: Page, name: string) {
  const tableName = properties(page).getByRole("textbox", { name: "Table name" });
  await tableName.fill(name);
  await tableName.press("Enter");
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("US1 — a mixed-case name is valid; a reserved word still warns", async ({ page }) => {
  await createTable(page, "Customer");
  await expect(badge(page)).toHaveAccessibleName("Validation: Valid");
  await renameTable(page, "Order");
  await expect(badge(page)).toHaveAccessibleName(/1 warning/);
  await renameTable(page, "unit price");
  await expect(badge(page)).toHaveAccessibleName(/1 warning/);
});

test("US2 — keyboard focus and hover open the tooltip; Esc closes it", async ({ page }) => {
  await createTable(page, "customer");
  const table = node(page, "customer");

  await table.hover({ position: { x: 40, y: 12 } });
  await expect(tooltip(page)).toBeVisible();
  await expect(tooltip(page)).toContainText("1 column");
  await expect(tooltip(page)).toContainText("Primary key: id");
  await page.mouse.move(0, 0);
  await expect(tooltip(page)).toBeHidden();

  // Keyboard: F6 to the canvas region, Home to its first table.
  while (!(await canvas(page).evaluate((el) => el.contains(document.activeElement))))
    await page.keyboard.press("F6");
  await page.keyboard.press("Home");
  await expect(table).toBeFocused();
  await expect(tooltip(page)).toBeVisible();
  await expect(table).toHaveAttribute("aria-describedby", "canvas-tooltip");
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(tooltip(page)).toBeHidden();
  await expect(table).toBeFocused();
});

test("US3 — side panels collapse, widen the canvas and stay collapsed after reload", async ({
  page,
}) => {
  const before = (await canvas(page).boundingBox())!.width;
  await page.getByRole("button", { name: "Collapse Modeling Tools" }).click();
  await page.getByRole("button", { name: "Collapse Properties" }).click();
  await expect(page.getByRole("button", { name: "Expand Modeling Tools" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(tools(page).getByRole("button", { name: "Add Table" })).toBeHidden();
  const after = (await canvas(page).boundingBox())!.width;
  expect(after).toBeGreaterThan(before + 200);
  await expectNoA11yViolations(page);

  await page.reload();
  await expect(page.getByRole("button", { name: "Expand Modeling Tools" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Expand Properties" })).toBeVisible();
  await page.getByRole("button", { name: "Expand Modeling Tools" }).click();
  await expect(tools(page).getByRole("button", { name: "Add Table" })).toBeVisible();
});

test("US4 — the minimap is 120 × 90", async ({ page }) => {
  await createTable(page, "customer");
  const box = await page.locator(".react-flow__minimap svg").boundingBox();
  expect(box).not.toBeNull();
  expect(Math.round(box!.width)).toBe(120);
  expect(Math.round(box!.height)).toBe(90);
});
