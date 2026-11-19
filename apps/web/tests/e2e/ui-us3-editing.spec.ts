/**
 * T032 (feature 006; US3 AS1 – AS5, SC-003, SC-006): faster editing.
 *
 * - Speed: a table with 10 named, typed columns, keyboard only. The key presses and the time are
 *   written to test-results/ui-us3-editing.json (recorded in checklists/visual-review.md).
 * - F2 renames a table in place on the canvas.
 * - axe passes with the in-place field and with the type list open.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { installFsAccessFake } from "./support/fsAccessFake";

const OUTPUT = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../test-results/ui-us3-editing.json",
);
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const column = (page: Page, name: string) =>
  properties(page).getByRole("group", { name: `Column ${name}`, exact: true });

const TYPES = [
  "bigint",
  "text",
  "varchar",
  "integer",
  "boolean",
  "date",
  "timestamptz",
  "numeric",
  "uuid",
  "jsonb",
];

test.beforeEach(async ({ page }) => {
  await installFsAccessFake(page);
  await page.goto("/");
});

test("a table with 10 named, typed columns from the keyboard (SC-003)", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  let keys = 0;
  const press = async (key: string) => {
    keys++;
    await page.keyboard.press(key);
  };
  const type = async (text: string) => {
    keys += text.length;
    await page.keyboard.type(text);
  };
  const focused = (target: Locator) =>
    target.evaluate((el) => el === document.activeElement).catch(() => false);
  /** Presses `key` until `target` has focus (each press counted). */
  const moveTo = async (target: Locator, key: string) => {
    for (let i = 0; i < 20 && !(await focused(target)); i++) await press(key);
    await expect(target).toBeFocused();
  };
  const inCanvas = () =>
    canvas(page)
      .evaluate((el) => el.contains(document.activeElement))
      .catch(() => false);

  const started = Date.now();
  for (let i = 0; i < 6 && !(await inCanvas()); i++) await press("F6");
  await press("t");
  await expect(properties(page).getByRole("textbox", { name: "Table name" })).toBeFocused();
  await press(`${process.platform === "darwin" ? "Meta" : "Control"}+A`);
  await type("invoice");
  await press("Enter");
  for (let i = 0; i < 6 && !(await inCanvas()); i++) await press("F6");
  await press("c");

  for (let i = 0; i < TYPES.length; i++) {
    const name = `field_${i + 1}`;
    const nameField = properties(page)
      .getByRole("group", { name: /^Column column_\d+$/ })
      .last()
      .getByRole("textbox", { name: "Name" });
    await expect(nameField).toBeFocused();
    await type(name);
    await press("Enter"); // commits the name and adds the next column
    await expect(
      properties(page)
        .getByRole("group", { name: /^Column column_\d+$/ })
        .getByRole("textbox", { name: "Name" }),
    ).toBeFocused();
    await press("Escape"); // …which is not wanted yet: back to this column
    await expect(column(page, name).getByRole("textbox", { name: "Name" })).toBeFocused();
    const typeField = column(page, name).getByRole("combobox", { name: "Type" });
    await moveTo(typeField, "Tab");
    await type(TYPES[i]!);
    await press("Enter");
    await expect(typeField).toHaveValue(TYPES[i]!);
    if (i < TYPES.length - 1) {
      await moveTo(column(page, name).getByRole("textbox", { name: "Name" }), "Shift+Tab");
      await press("Enter"); // unchanged name: adds the next column
    }
  }
  const seconds = (Date.now() - started) / 1000;

  await expect(node(page, "invoice")).toHaveAccessibleName(/10 columns/);
  for (let i = 0; i < TYPES.length; i++) {
    await expect(
      column(page, `field_${i + 1}`).getByRole("combobox", { name: "Type" }),
    ).toHaveValue(TYPES[i]!);
  }
  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(
    OUTPUT,
    JSON.stringify({ browser: testInfo.project.name, columns: 10, keys, seconds }, null, 2),
  );
  console.log(`[ui-us3-editing] ${testInfo.project.name}: ${keys} keys, ${seconds.toFixed(1)} s`);
});

test("F2 renames a table in place; axe passes with the field and the type list open", async ({
  page,
}) => {
  await page
    .getByRole("complementary", { name: "Modeling Tools" })
    .getByRole("button", { name: "Table" })
    .click();
  await expect(node(page, "table_1")).toBeVisible();
  await node(page, "table_1").focus();
  await page.keyboard.press("F2");
  const field = canvas(page).getByRole("textbox", { name: "Table name" });
  await expect(field).toBeFocused();
  await expectNoA11yViolations(page);
  await page.keyboard.type("invoice");
  await page.keyboard.press("Enter");
  await expect(node(page, "invoice")).toBeFocused();

  await properties(page).getByRole("button", { name: "Add column" }).click();
  const combo = properties(page).getByRole("combobox", { name: "Type" });
  await combo.click();
  await expect(combo).toHaveAttribute("aria-expanded", "true");
  await expectNoA11yViolations(page);
});
