/**
 * T014, T018 (feature 010; US1 AS1 – AS6, US3 AS1 – AS4; FR-010 – FR-016, FR-050, FR-051;
 * SC-003, SC-006): the data grid with the keyboard, NULL and default, undo/redo, paste from a
 * spreadsheet, the 1,000-row limit, and saving the rows with the model, under the production CSP.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { savedFiles } from "./support/fsAccessFake";
import { cspViolations, openModel, startEditor, type ModelJson } from "./support/imageExport";

const ids = (kind: string, n: number) => `${kind}_01JDA${String(n).padStart(21, "0")}`;
const columnJson = (n: number, name: string, dataType: string, extra: object = {}) => ({
  id: ids("col", n),
  name,
  dataType,
  length: null,
  precision: null,
  scale: null,
  nullable: true,
  default: null,
  identity: false,
  ...extra,
});

/** A model with one table `person (id integer PK NOT NULL, name varchar(5), active boolean)`. */
function personModel(
  rows: Array<{ id: string; values: Record<string, string | null> }> = [],
): ModelJson {
  const model = {
    formatVersion: 1,
    dialect: "postgresql",
    schema: {
      tables: [
        {
          id: ids("tbl", 1),
          name: "person",
          columns: [
            columnJson(1, "id", "integer", { nullable: false }),
            columnJson(2, "name", "varchar", { length: 5 }),
            columnJson(3, "active", "boolean"),
          ],
          primaryKey: { id: ids("pk", 1), name: null, columnIds: [ids("col", 1)] },
          uniqueConstraints: [],
          indexes: [],
        },
      ],
      foreignKeys: [],
    },
    layout: {
      tables: { [ids("tbl", 1)]: { x: 96, y: 64 } },
      viewport: { x: 0, y: 0, zoomPercent: 100 },
    },
    ...(rows.length ? { data: { tables: { [ids("tbl", 1)]: { rows } } } } : {}),
  };
  return model as unknown as ModelJson;
}

const grid = (page: Page) => page.getByRole("grid", { name: "Rows of person" });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Data of person" });
const cell = (page: Page, column: string, row: number) =>
  grid(page)
    .getByRole("row")
    .nth(row)
    .getByRole("gridcell")
    // The first cell of a row holds its selection checkbox (feature 017).
    .nth(1 + ["id", "name", "active"].indexOf(column));

async function openGrid(page: Page) {
  const table = page.locator("[data-table-id]").first();
  await table.getByRole("button", { name: "Actions for table person" }).click();
  await page.getByRole("menuitem", { name: "Edit data…" }).click();
  await expect(dialog(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await startEditor(page);
});

test("US1 — add rows, type values, NULL and default, delete, undo and redo, by keyboard", async ({
  page,
}) => {
  await openModel(page, "people.schemaforge.json", personModel());
  await openGrid(page);
  await expect(dialog(page).getByRole("button", { name: "Add row" })).toBeFocused();
  await expectNoA11yViolations(page);

  // Add a row and type: typing replaces, Enter commits and moves down, Tab moves right.
  await page.keyboard.press("Enter"); // Add row (focused)
  await expect(cell(page, "id", 1)).toBeFocused();
  await page.keyboard.type("1");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Ann");
  await page.keyboard.press("Tab");
  // The boolean editor is a choice of true/false.
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByRole("combobox", { name: "active, row 1" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(cell(page, "id", 1)).toHaveText("1");
  await expect(cell(page, "name", 1)).toHaveText("Ann");
  await expect(cell(page, "active", 1)).toHaveText("true");

  // Ctrl+Enter adds a row after the active one; a new row is all "default".
  await page.keyboard.press("Control+Enter");
  await expect(grid(page).getByRole("row")).toHaveCount(3);
  await expect(cell(page, "id", 2)).toHaveText("default");
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");

  // Delete sets NULL; Use default unsets.
  await cell(page, "name", 2).click();
  await page.keyboard.press("Delete");
  await expect(cell(page, "name", 2)).toHaveText("NULL");
  await dialog(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Use default" }).click();
  await expect(cell(page, "name", 2)).toHaveText("default");
  await expectNoA11yViolations(page);

  // Ctrl+Delete deletes the active row; undo brings it back, redo removes it again.
  await cell(page, "id", 2).click();
  await page.keyboard.press("Control+Delete");
  await expect(grid(page).getByRole("row")).toHaveCount(2);
  await page.keyboard.press("Control+Z");
  await expect(grid(page).getByRole("row")).toHaveCount(3);
  await page.keyboard.press("Control+Shift+Z");
  await expect(grid(page).getByRole("row")).toHaveCount(2);

  // Saved with the model (AS5).
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await page.keyboard.press("Control+S");
  await expect
    .poll(async () => (await savedFiles(page))["people.schemaforge.json"] ?? "")
    .toContain('"data"');
  const saved = JSON.parse((await savedFiles(page))["people.schemaforge.json"]!) as {
    data: { tables: Record<string, { rows: Array<{ values: Record<string, string | null> }> }> };
  };
  expect(Object.values(saved.data.tables)[0]!.rows.map((r) => r.values)).toEqual([
    { [ids("col", 1)]: "1", [ids("col", 2)]: "Ann", [ids("col", 3)]: "true" },
  ]);
  expect(await cspViolations(page)).toEqual([]);
});

test("US3 — paste a spreadsheet block: rows added, extra columns left out, one undo step", async ({
  page,
}) => {
  await openModel(
    page,
    "people.schemaforge.json",
    personModel([{ id: ids("row", 1), values: { [ids("col", 1)]: "1" } }]),
  );
  await openGrid(page);
  await cell(page, "id", 1).click();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", '1\tAnn\ttrue\textra\n2\t\tfalse\n3\t"B ""b"""\tfalse\n');
    // Firefox ignores clipboardData in the ClipboardEvent constructor; React reads the property.
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.activeElement!.dispatchEvent(event);
  });
  await expect(grid(page).getByRole("row")).toHaveCount(4);
  await expect(cell(page, "name", 2)).toHaveText("NULL"); // empty field → NULL
  await expect(cell(page, "name", 3)).toHaveText('B "b"');
  await expect(page.getByTestId("data-announcement")).toContainText(
    "Pasted 3 rows, added 2, left out 1 column that didn't fit.",
  );
  await page.keyboard.press("Control+Z");
  await expect(grid(page).getByRole("row")).toHaveCount(2);
  await expect(cell(page, "name", 1)).toHaveText("default");
});

test("US1 AS6 — the 1,001st row is refused", async ({ page }) => {
  const rows = Array.from({ length: 1000 }, (_, n) => ({
    id: ids("row", n + 1),
    values: { [ids("col", 1)]: String(n + 1) },
  }));
  await openModel(page, "full.schemaforge.json", personModel(rows));
  await openGrid(page);
  await expect(page.getByTestId("data-row-count")).toContainText("1,000 of 1,000 rows");
  await expect(dialog(page).getByRole("button", { name: "Add row" })).toBeDisabled();
  await cell(page, "id", 1).click();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByTestId("data-announcement")).toHaveText(
    "A table holds at most 1,000 rows.",
  );
});

/** Feature 017 (US1 – US3): row selection, delete with a count, one undo step, the toolbar. */
test("017 — select rows by click, Shift+click, Space and Ctrl+A; delete them in one undo step", async ({
  page,
}) => {
  const rows = Array.from({ length: 6 }, (_, n) => ({
    id: ids("row", n + 1),
    values: { [ids("col", 1)]: String(n + 1) },
  }));
  await openModel(page, "people.schemaforge.json", personModel(rows));
  await openGrid(page);
  const box = (row: number) => dialog(page).getByRole("checkbox", { name: `Select row ${row}` });
  const bar = page.getByTestId("data-selection-bar");

  // Toolbar: primary actions, a More menu, the sandbox check as the primary button.
  const toolbar = dialog(page).getByRole("toolbar", { name: "Rows" });
  for (const name of [
    "Add row",
    "Delete selected",
    "Undo",
    "Redo",
    "More",
    "Check data in sandbox",
  ])
    await expect(toolbar.getByRole("button", { name })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Delete selected" })).toBeDisabled();
  await toolbar.getByRole("button", { name: "More" }).click();
  for (const name of [
    "Set NULL",
    "Use default",
    "Import CSV…",
    "Generate sample rows…",
    "Export CSV",
  ])
    await expect(page.getByRole("menuitem", { name })).toBeVisible();
  await page.keyboard.press("Escape");

  // Click, then Shift+click a range: rows 2 – 4.
  await box(2).click();
  await box(4).click({ modifiers: ["Shift"] });
  await expect(bar).toContainText("3 selected");
  await expect(grid(page).getByRole("row", { selected: true })).toHaveCount(3);
  // Ctrl+click adds one without clearing.
  await box(6).click({ modifiers: ["Control"] });
  await expect(bar).toContainText("4 selected");
  await expect(dialog(page).getByRole("checkbox", { name: "Select all rows" })).toHaveJSProperty(
    "indeterminate",
    true,
  );
  await expectNoA11yViolations(page);

  // Clear; then Space toggles the active row and Ctrl+A selects all.
  await bar.getByRole("button", { name: "Clear" }).click();
  await expect(bar).toBeHidden();
  await cell(page, "id", 1).click();
  await page.keyboard.press("Space");
  await expect(bar).toContainText("1 selected");
  await page.keyboard.press("Control+A");
  await expect(bar).toContainText("6 selected");
  await expect(dialog(page).getByRole("checkbox", { name: "Select all rows" })).toBeChecked();

  // Delete asks with the count; cancel keeps the rows.
  await page.keyboard.press("Delete");
  const confirm = page.getByRole("alertdialog", { name: "Delete 6 rows?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(grid(page).getByRole("row")).toHaveCount(7);

  // Select rows 1 – 3 and delete them; one undo brings all three back, redo removes them again.
  await page.keyboard.press("Control+A");
  await box(4).click();
  await box(5).click();
  await box(6).click();
  await expect(bar).toContainText("3 selected");
  await bar.getByRole("button", { name: "Delete selected" }).click();
  await page
    .getByRole("alertdialog", { name: "Delete 3 rows?" })
    .getByRole("button", {
      name: "Delete 3 rows",
    })
    .click();
  await expect(grid(page).getByRole("row")).toHaveCount(4);
  await expect(cell(page, "id", 1)).toHaveText("4");
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).locator('[role="gridcell"]:focus')).toHaveCount(1);
  await dialog(page).getByRole("button", { name: "Undo" }).click();
  await expect(grid(page).getByRole("row")).toHaveCount(7);
  await dialog(page).getByRole("button", { name: "Redo" }).click();
  await expect(grid(page).getByRole("row")).toHaveCount(4);
  await cell(page, "id", 1).click();
  await page.keyboard.press("Control+Z");
  await expect(grid(page).getByRole("row")).toHaveCount(7);
  await page.keyboard.press("Control+Shift+Z");
  await expect(grid(page).getByRole("row")).toHaveCount(4);
  expect(await cspViolations(page)).toEqual([]);
});

test("017 — Export CSV downloads the rows as <schema>.csv", async ({ page }) => {
  await openModel(
    page,
    "Shop.schemaforge.json",
    personModel([{ id: ids("row", 1), values: { [ids("col", 1)]: "1", [ids("col", 2)]: "A,b" } }]),
  );
  await openGrid(page);
  await dialog(page).getByRole("button", { name: "More" }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export CSV" }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("Shop.csv");
  const { readFile } = await import("node:fs/promises");
  expect(await readFile((await download.path())!, "utf8")).toBe('id,name,active\r\n1,"A,b",\r\n');
});
