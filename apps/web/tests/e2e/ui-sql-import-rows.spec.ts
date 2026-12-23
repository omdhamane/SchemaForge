/**
 * Feature 014 (US1 – US3, FR-008 – FR-011, SC-001): INSERT rows in the SQL import, signed out,
 * against a stubbed `POST /api/v1/import-sql` answering with what the schema engine returns for
 * samples/shop-test (tests/e2e/fixtures/sql-import/README.md).
 *
 * - Schema and seed together: the review shows the rows per table; the model opens with them.
 * - Seed alone into the open schema: "Add rows", one undoable step; a duplicate row is imported
 *   and listed under "Imported with problems". axe in each review state.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { installFsAccessFake } from "./support/fsAccessFake";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const WITH_ROWS = readFileSync(here("./fixtures/sql-import/shop-with-rows.result.json"), "utf8");
const SEED = readFileSync(here("./fixtures/sql-import/shop-seed.result.json"), "utf8");

interface Body {
  summary: { rows?: number };
  inserts: Array<{ rows: unknown[] }>;
}
/** The schema alone: the same answer without its rows. */
const schemaOnly = () => {
  const body = JSON.parse(WITH_ROWS) as Body;
  return JSON.stringify({ ...body, summary: { ...body.summary, rows: 0 }, inserts: [] });
};

const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const nodes = (page: Page) => canvas(page).locator("[data-table-id]");
const dialog = (page: Page) => page.getByRole("dialog", { name: "Import SQL" });
const script = (page: Page) => dialog(page).getByRole("textbox", { name: "SQL script" });

/** Answers with `answer(script)` for each import request. */
async function stubEngine(page: Page, answer: (sql: string) => string) {
  await page.route("**/api/v1/import-sql**", async (route) => {
    const body = answer(route.request().postData() ?? "");
    await route.fulfill({ status: 200, contentType: "application/json", body });
  });
}

async function readScript(page: Page, sql: string) {
  await page.getByRole("banner").getByRole("button", { name: "File menu" }).click();
  await page.getByRole("menuitem", { name: "Import SQL…" }).click();
  await expect(dialog(page)).toBeVisible();
  await script(page).fill(sql);
  await dialog(page).getByRole("button", { name: "Read script" }).click();
  await expect(dialog(page).getByRole("heading", { name: "What will be imported" })).toBeFocused();
}

test.beforeEach(async ({ page }) => {
  await installFsAccessFake(page);
  await page.goto("/");
});

test("schema and seed together: rows per table in the review, all 200 imported (US1, SC-001)", async ({
  page,
}) => {
  await stubEngine(page, () => WITH_ROWS);
  await readScript(page, "CREATE TABLE customer (…); INSERT INTO customer …;");
  await expect(dialog(page).getByRole("heading", { name: "Rows (200)" })).toBeVisible();
  const counts = dialog(page).getByTestId("import-row-counts");
  await expect(counts.getByRole("term")).toHaveText([
    "customer",
    "address",
    "category",
    "product",
    "orders",
    "order_item",
    "payment",
    "review",
  ]);
  await expect(counts.getByRole("definition")).toHaveText([
    "15",
    "20",
    "8",
    "23",
    "30",
    "68",
    "16",
    "20",
  ]);
  await expect(dialog(page)).toContainText("Everything in the script was imported.");
  await expectNoA11yViolations(page);
  await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog(page)).toBeHidden();
  // The canvas draws only the tables in view; the announcement counts them all.
  await expect(nodes(page).first()).toBeVisible();
  await expect(page.getByTestId("import-announcement")).toHaveText(
    "Imported 8 tables and 200 rows.",
  );
});

test("seed alone adds its rows to the open schema; a duplicate is imported and listed (US2, US3)", async ({
  page,
}) => {
  const seed = JSON.parse(SEED) as Body;
  // One more category row with id 1: a duplicate primary key on its own line.
  const category = seed.inserts[0]!;
  const duplicate = { ...category, line: 500, rows: [{ line: 500, values: ["1", "Again", null] }] };
  const withDuplicate = JSON.stringify({ ...seed, inserts: [...seed.inserts, duplicate] });
  await stubEngine(page, (sql) => (sql.includes("CREATE TABLE") ? schemaOnly() : withDuplicate));

  await readScript(page, "CREATE TABLE customer (…);");
  await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByTestId("import-announcement")).toHaveText("Imported 8 tables.");

  await readScript(page, "INSERT INTO category …;");
  await expect(dialog(page).getByTestId("import-rows-mode")).toBeVisible();
  await expect(dialog(page).getByRole("heading", { name: "Rows (201)" })).toBeVisible();
  const flagged = dialog(page).getByRole("region", { name: "Imported with problems (1)" });
  await expect(flagged).toContainText("Line 500: category: Same primary key as row 1.");
  await expectNoA11yViolations(page);
  await dialog(page).getByRole("button", { name: "Add rows with 1 problem" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByTestId("import-announcement")).toHaveText("Added 201 rows to 8 tables.");
  // One command: one undo step.
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();
});
