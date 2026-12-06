/**
 * UI tweaks: SF-V004 ignores letter case, canvas tooltips (hover and keyboard focus, Escape closes
 * them), the smaller minimap, and the collapsible side panels.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { installFsAccessFake, stageFile } from "./support/fsAccessFake";

const FIXTURES = join(
  import.meta.dirname,
  "../../../../packages/contracts/fixtures/canonical-schema/v1",
);
const fixture = (group: string, name: string) =>
  readFileSync(join(FIXTURES, group, `${name}.json`), "utf8");

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const header = (page: Page) => page.getByRole("banner");
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const tooltip = (page: Page) => page.getByRole("tooltip");
const badge = (page: Page) => header(page).getByRole("button", { name: /^Validation:/ });

async function open(page: Page, group: string, name: string) {
  await stageFile(page, `${name}.schemaforge.json`, fixture(group, name));
  await header(page).getByRole("button", { name: "Open" }).click();
}

test.beforeEach(async ({ page }) => {
  await installFsAccessFake(page);
  await page.goto("/");
});

test("SF-V004: a mixed-case name does not warn; a reserved word or a special character does", async ({
  page,
}) => {
  await open(page, "semantic", "v004-mixed-case");
  await expect(node(page, "Customer")).toBeVisible();
  // "ORDER" (reserved, in any case) and "Last-Name" warn; "Customer", "CustomerId" and
  // "MiddleName" don't.
  await expect(badge(page)).toHaveAccessibleName("Validation: 0 errors, 2 warnings");
  await badge(page).click();
  const issues = page
    .getByRole("region", { name: "Issues" })
    .getByRole("list", { name: "Validation issues" });
  await expect(issues.getByText(/"ORDER" is a reserved word/)).toBeVisible();
  await expect(issues.getByText(/"Last-Name" needs quoting/)).toBeVisible();
  await expect(issues.getByText(/"Customer"/)).toHaveCount(0);
});

test.describe("canvas tooltips", () => {
  test.beforeEach(async ({ page }) => {
    await open(page, "valid", "junction-table");
    await expect(node(page, "order_product")).toBeVisible();
    // The fixture's layout is wider than the canvas: show every table.
    await canvas(page).getByRole("button", { name: "Fit view" }).click();
  });

  test("hovering a table, a column and a relationship shows its key details", async ({ page }) => {
    await node(page, "order_product").getByText("order_product", { exact: true }).hover();
    await expect(tooltip(page)).toContainText("Table order_product");
    await expect(tooltip(page)).toContainText("Primary key: order_id, product_id");
    await expect(tooltip(page)).toContainText("References: orders, product");
    await expect(node(page, "order_product")).toHaveAttribute("aria-describedby", /.+/);

    const column = node(page, "order_product").locator("[data-canvas-column-id]").first();
    await column.hover();
    await expect(tooltip(page)).toContainText("order_product.order_id");
    await expect(tooltip(page)).toContainText("Foreign key → orders.id");

    // A point on the first relationship's line that no table covers (its bounding box centre may
    // be off the line, and edges are drawn under the tables).
    await page.mouse.move(0, 0);
    await expect(tooltip(page)).toHaveCount(0);
    const point = await page
      .locator("[data-relationship] path.react-flow__edge-path")
      .first()
      .evaluate((path: SVGPathElement) => {
        const group = path.closest("[data-relationship]")!;
        const length = path.getTotalLength();
        for (let i = 1; i < 50; i++) {
          const at = path.getPointAtLength((length * i) / 50);
          const { x, y } = new DOMPoint(at.x, at.y).matrixTransform(path.getScreenCTM()!);
          if (group.contains(document.elementFromPoint(x, y))) return { x, y };
        }
        throw new Error("no uncovered point on the relationship");
      });
    await page.mouse.move(point.x, point.y);
    await expect(tooltip(page)).toContainText("Relationship order_product_");
    await expect(tooltip(page)).toContainText("On delete: CASCADE");

    await page.keyboard.press("Escape");
    await expect(tooltip(page)).toHaveCount(0);
    await page.mouse.move(0, 0);
  });

  test("keyboard focus on a table shows its tooltip; Escape closes it and keeps focus", async ({
    page,
  }) => {
    // A click focuses a table without a tooltip; the arrow key then moves focus by keyboard.
    await node(page, "order_product").locator("> div").first().click();
    await page.mouse.move(0, 0);
    await expect(tooltip(page)).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    const focused = node(page, "orders");
    await expect(focused).toBeFocused();
    await expect(tooltip(page)).toContainText("Table orders");
    await expect(tooltip(page)).toContainText("Referenced by: order_product");
    await expect(focused).toHaveAttribute(
      "aria-describedby",
      (await tooltip(page).getAttribute("id")) ?? "",
    );
    await expectNoA11yViolations(page);

    await page.keyboard.press("Escape");
    await expect(tooltip(page)).toHaveCount(0);
    await expect(focused).toBeFocused();
    await expect(focused).not.toHaveAttribute("aria-describedby");
  });
});

test("the minimap is 40% smaller than React Flow's 200 × 150 px default", async ({ page }) => {
  const box = await canvas(page).locator(".react-flow__minimap svg").boundingBox();
  expect(box?.width).toBe(120);
  expect(box?.height).toBe(90);
});

test("both side panels collapse, stay collapsed after a reload, and expand again", async ({
  page,
}) => {
  const collapseTools = tools(page).getByRole("button", { name: "Collapse Modeling Tools" });
  await expect(collapseTools).toHaveAttribute("aria-expanded", "true");
  const toolsWidth = (await tools(page).boundingBox())!.width;
  await collapseTools.click();
  const expandTools = tools(page).getByRole("button", { name: "Expand Modeling Tools" });
  await expect(expandTools).toHaveAttribute("aria-expanded", "false");
  await expect(expandTools).toBeFocused();
  await expect(tools(page).getByRole("button", { name: "Add Table" })).toBeHidden();
  expect((await tools(page).boundingBox())!.width).toBeLessThan(toolsWidth);

  await properties(page).getByRole("button", { name: "Collapse Properties" }).click();
  await expect(properties(page).getByRole("region", { name: "Schema summary" })).toBeHidden();
  await expectNoA11yViolations(page);

  await page.reload();
  await expect(tools(page).getByRole("button", { name: "Expand Modeling Tools" })).toBeVisible();
  await expect(properties(page).getByRole("button", { name: "Expand Properties" })).toBeVisible();

  // A command that needs a field in the collapsed Properties panel expands it.
  await page.getByRole("button", { name: "Add table" }).click();
  await expect(properties(page).getByRole("textbox", { name: "Table name" })).toBeFocused();
  await expect(properties(page).getByRole("button", { name: "Collapse Properties" })).toBeVisible();

  await tools(page).getByRole("button", { name: "Expand Modeling Tools" }).click();
  await expect(tools(page).getByRole("button", { name: "Add Table" })).toBeVisible();
});
