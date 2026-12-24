/**
 * Feature 015 (US4; FR-007, FR-008, SC-003): no text or control overflows its dialog, card or
 * panel at 1280, 1440 and 375 px: the dashboard with long names, the search list, Manage schemas
 * and its dialogs, the sign-in page, and the data grid with long values (truncated with the full
 * value as a tooltip, sticky header and number column, horizontal scroll). No stack.
 */
import { expect, test } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { openModel, startEditor, type ModelJson } from "./support/imageExport";
import { expectNoOverflow } from "./support/overflow";
import { WIDTHS, schema, stubSignedIn } from "./support/stubbedProjects";

const LONG = "Customer_relationship_management_schema_with_a_really_long_name_that_never_breaks_x";
const LONG_VALUE =
  "This is a long text value that is much wider than its column and must be cut with an ellipsis";

for (const size of WIDTHS) {
  test.describe(`at ${size.width} px`, () => {
    test.use({ viewport: size });

    test("dashboard, search list, Manage schemas and its dialogs", async ({ page }) => {
      await stubSignedIn(page, [
        schema(1, LONG, { storageBytes: 9_876_543, rows: 123_456 }),
        ...Array.from({ length: 9 }, (_, i) => schema(i + 2, `${LONG.slice(0, 40)} ${i}`)),
      ]);
      await page.goto("/");
      await expect(page.getByRole("list", { name: "Schemas", exact: true })).toBeVisible();
      await expectNoOverflow(page);

      await page.getByRole("combobox", { name: "Search schemas" }).fill("customer");
      await expect(page.getByRole("listbox")).toBeVisible();
      await expectNoOverflow(page);
      await page.keyboard.press("Escape");

      await page.goto("/schemas");
      await expect(page.getByRole("table", { name: "Your schemas" })).toBeVisible();
      await expectNoOverflow(page);
      // The name is truncated with the full name as a tooltip.
      await expect(page.getByRole("link", { name: LONG })).toHaveAttribute("title", LONG);

      await page.getByRole("button", { name: `Actions for ${LONG}`, exact: true }).click();
      await page.getByRole("menuitem", { name: "Delete permanently…" }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await expectNoOverflow(page);
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: `Actions for ${LONG}`, exact: true }).click();
      await page.getByRole("menuitem", { name: "Rename" }).click();
      await expect(page.getByRole("dialog", { name: "Rename schema" })).toBeVisible();
      await expectNoOverflow(page);
    });

    test("sign-in page", async ({ page }) => {
      await page.goto("/sign-in");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectNoOverflow(page);
    });

    test("data grid with long values", async ({ page }) => {
      // The editor needs a desktop window to open the table; the dialog is checked at `size`.
      await page.setViewportSize({ width: 1280, height: 800 });
      await startEditor(page);
      await openModel(page, "wide.schemaforge.json", wideModel());
      await page
        .locator("[data-table-id]")
        .first()
        .getByRole("button", { name: "Actions for table customer" })
        .click();
      await page.getByRole("menuitem", { name: "Edit data…" }).click();
      const dialog = page.getByRole("dialog", { name: "Data of customer" });
      await expect(dialog).toBeVisible();
      await page.setViewportSize(size);
      await expectNoOverflow(page, '[role="dialog"]');

      const grid = dialog.getByRole("grid", { name: "Rows of customer" });
      const value = grid.getByText(LONG_VALUE).first();
      await expect(value).toHaveAttribute("title", LONG_VALUE);
      // Cut with an ellipsis: the text is wider than the cell shows.
      expect(await value.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      // The grid scrolls sideways; the header row and the row numbers stay put.
      const scroller = grid.locator("xpath=..");
      expect(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      const box = (await scroller.boundingBox())!;
      // Sideways: the selection checkboxes stay at the left edge and the row numbers right after
      // them (feature 017 added the checkbox column).
      // Polled: on a slow runner the sticky cells settle a frame or two after the scroll.
      const checkboxCell = grid.getByRole("gridcell").first();
      const rowNumber = grid.getByRole("rowheader").first();
      const numberX = (await rowNumber.boundingBox())!.x;
      await scroller.evaluate((el) => el.scrollTo({ left: 400, behavior: "instant" }));
      await expect
        .poll(async () => Math.abs((await checkboxCell.boundingBox())!.x - box.x))
        .toBeLessThanOrEqual(2);
      await expect
        .poll(async () => Math.abs((await rowNumber.boundingBox())!.x - numberX))
        .toBeLessThanOrEqual(2);
      // Down: the header row stays at the top.
      await scroller.evaluate((el) => el.scrollTo({ left: 0, top: 300, behavior: "instant" }));
      const header = grid.getByRole("columnheader", { name: "#" });
      await expect
        .poll(async () => Math.abs((await header.boundingBox())!.y - box.y))
        .toBeLessThanOrEqual(2);
      if (size.width === 1280) await expectNoA11yViolations(page);
    });
  });
}

function wideModel(): ModelJson {
  const id = (kind: string, n: number) => `${kind}_01JDA${String(n).padStart(21, "0")}`;
  const names = ["id", "full_name", "notes", "active", "created_on", "score", "comment", "city"];
  const types = ["integer", "text", "text", "boolean", "date", "numeric", "text", "text"];
  const columns = names.map((name, i) => ({
    id: id("col", i + 1),
    name,
    dataType: types[i],
    length: null,
    precision: null,
    scale: null,
    nullable: i !== 0,
    default: null,
    identity: false,
  }));
  const rows = Array.from({ length: 30 }, (_, r) => ({
    id: id("row", r + 1),
    values: {
      [id("col", 1)]: String(r + 1),
      [id("col", 2)]: LONG_VALUE,
      [id("col", 3)]: LONG_VALUE,
      [id("col", 4)]: "true",
      [id("col", 5)]: "2026-12-23",
      [id("col", 6)]: "12345.678",
      [id("col", 7)]: LONG_VALUE,
      [id("col", 8)]: "Pune",
    },
  }));
  return {
    formatVersion: 1,
    dialect: "postgresql",
    schema: {
      tables: [
        {
          id: id("tbl", 1),
          name: "customer",
          columns,
          primaryKey: { id: id("pk", 1), name: null, columnIds: [id("col", 1)] },
          uniqueConstraints: [],
          indexes: [],
        },
      ],
      foreignKeys: [],
    },
    layout: {
      tables: { [id("tbl", 1)]: { x: 96, y: 64 } },
      viewport: { x: 0, y: 0, zoomPercent: 100 },
    },
    data: { tables: { [id("tbl", 1)]: { rows } } },
  } as unknown as ModelJson;
}
