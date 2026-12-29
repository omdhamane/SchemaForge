/**
 * Feature 018 (US1 – US3; FR-050 – FR-054): the SQL Worksheet page. File → SQL Worksheet (or the
 * dashboard) opens `/projects/<id>/worksheet`; the object explorer inserts names and SELECTs; the
 * CodeMirror editor (lazy, in a shadow root) runs the selection or the statement at the cursor
 * with Ctrl+Enter; the grid shows columns, types, rows and NULL, sorts, copies and exports CSV;
 * a refusal shows its reason and marks its position; Run becomes Cancel while a query runs;
 * worksheet tabs, Query details and History; leaving the page ends the session. The session, the
 * project and the sandbox are stubbed: no stack. Runs under the production CSP with zero
 * violations, with axe checks in every state.
 */
import { expect, test, type Page, type Route } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";

const PROJECT = "0b6f2a4e-6f1d-4c55-9a51-3d1f9d2a7c11";
const SESSION = "5c1e9a8b-2f6d-4f0a-8c3e-7b9d1a2e4f61";
const json = (route: Route, status: number, body: unknown, headers: Record<string, string> = {}) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body), headers });

const ids = (kind: string, n: number) => `${kind}_01JDA${String(n).padStart(21, "0")}`;
const column = (
  n: number,
  name: string,
  dataType: string,
  extra: Record<string, unknown> = {},
) => ({
  id: ids("col", n),
  name,
  dataType,
  length: null,
  precision: null,
  scale: null,
  nullable: false,
  default: null,
  identity: false,
  ...extra,
});
const model = {
  formatVersion: 1,
  dialect: "postgresql",
  schema: {
    tables: [
      {
        id: ids("tbl", 1),
        name: "person",
        columns: [
          column(1, "id", "integer", { identity: true }),
          column(2, "name", "varchar", { length: 40, nullable: true }),
        ],
        primaryKey: { id: ids("pk", 1), name: null, columnIds: [ids("col", 1)] },
        uniqueConstraints: [],
        indexes: [],
      },
      {
        id: ids("tbl", 2),
        name: "orders",
        columns: [
          column(3, "id", "integer", { identity: true }),
          column(4, "person_id", "integer"),
        ],
        primaryKey: { id: ids("pk", 2), name: null, columnIds: [ids("col", 3)] },
        uniqueConstraints: [],
        indexes: [],
      },
    ],
    foreignKeys: [
      {
        id: ids("fk", 1),
        name: null,
        childTableId: ids("tbl", 2),
        childColumnIds: [ids("col", 4)],
        parentTableId: ids("tbl", 1),
        parentColumnIds: [ids("col", 1)],
        onDelete: "NO ACTION",
        onUpdate: "NO ACTION",
      },
    ],
  },
  layout: {
    tables: { [ids("tbl", 1)]: { x: 96, y: 64 }, [ids("tbl", 2)]: { x: 496, y: 64 } },
    viewport: { x: 0, y: 0, zoomPercent: 100 },
  },
};

const worksheetSession = {
  id: SESSION,
  projectId: PROJECT,
  revision: 2,
  status: "ready",
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  endedAt: null,
  endReason: null,
  tables: [
    {
      name: "person",
      columns: [
        { name: "id", type: "integer" },
        { name: "name", type: "character varying" },
      ],
    },
    {
      name: "orders",
      columns: [
        { name: "id", type: "integer" },
        { name: "person_id", type: "integer" },
      ],
    },
  ],
  limits: {
    timeoutMs: 30000,
    maxRows: 10000,
    maxBytes: 5242880,
    maxQueryBytes: 102400,
    queriesPerHour: 60,
    concurrentPerUser: 2,
  },
};

const project = {
  id: PROJECT,
  name: "Shop",
  archived: false,
  createdAt: "2026-12-25T09:00:00.000Z",
  updatedAt: "2026-12-25T09:30:00.000Z",
  latestRevision: 2,
};

interface Stub {
  calls: string[];
  bodies: Array<{ queryId: string; sql: string }>;
  /** Holds the next query's answer until released. */
  hold: { release?: () => void; active: boolean };
}

async function stubStack(page: Page): Promise<Stub> {
  const stub: Stub = { calls: [], bodies: [], hold: { active: false } };
  await page.route("**/api/v1/auth/refresh", (route) =>
    json(route, 200, {
      accessToken: "e2e-token",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      user: { id: "u-1", email: "ana@example.com" },
    }),
  );
  await page.route(`**/api/v1/projects/${PROJECT}`, (route) => json(route, 200, project));
  await page.route("**/api/v1/projects?**", (route) => json(route, 200, { projects: [project] }));
  await page.route(`**/api/v1/projects/${PROJECT}/revisions/2/document`, (route) =>
    json(route, 200, model),
  );
  await page.route(`**/api/v1/projects/${PROJECT}/worksheet-sessions**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    stub.calls.push(`${request.method()} ${url.pathname.replace(/^.*worksheet-sessions/, "")}`);
    if (request.method() === "POST" && url.pathname.endsWith("/worksheet-sessions"))
      return json(route, 201, worksheetSession);
    if (request.method() === "DELETE")
      return route.fulfill({ status: request.url().includes("/queries/") ? 202 : 204 });
    if (request.method() === "POST" && url.pathname.endsWith("/queries")) {
      const body = request.postDataJSON() as { queryId: string; sql: string };
      stub.bodies.push(body);
      if (stub.hold.active) {
        await new Promise<void>((resolve) => (stub.hold.release = resolve));
        return json(route, 409, {
          code: "QUERY_CANCELLED",
          message: "The query was cancelled.",
          correlationId: "e2e",
        });
      }
      if (/pg_catalog/.test(body.sql))
        return json(route, 422, {
          code: "QUERY_NOT_ALLOWED",
          message: "Only the session's tables can be read; pg_catalog.pg_roles is not one of them.",
          reason: "catalog",
          position: { offset: 14, line: 1, column: 15 },
          correlationId: "e2e",
        });
      return json(route, 200, {
        queryId: body.queryId,
        columns: [
          { name: "id", type: "integer" },
          { name: "name", type: "character varying" },
        ],
        rows: [
          ["1", "Ana"],
          ["2", null],
          ["3", "NULL"],
        ],
        rowCount: 3,
        truncated: null,
        elapsedMs: 7,
      });
    }
    return json(route, 404, { code: "NOT_FOUND", message: "Not found.", correlationId: "e2e" });
  });
  return stub;
}

async function collectCspViolations(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const list = ((window as unknown as { __csp?: string[] }).__csp ??= []);
      list.push(`${event.effectiveDirective} blocked ${event.blockedURI}`);
    });
  });
}

const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);

const main = (page: Page) => page.getByRole("main");
const editor = (page: Page) => main(page).getByRole("textbox", { name: "SQL query" });
const explorer = (page: Page) => main(page).getByRole("tree", { name: "Objects" });
const results = (page: Page) => main(page).getByRole("region", { name: "Results" });
const grid = (page: Page) => main(page).getByRole("grid", { name: "Query results" });
const worksheetTab = (page: Page, name: string) =>
  main(page).getByRole("tablist", { name: "Worksheets" }).getByRole("tab", { name });
const ended = () => stub.calls.filter((c) => c === `DELETE /${SESSION}`);

async function openWorksheet(page: Page) {
  await page.getByRole("button", { name: "File menu" }).click();
  await page.getByRole("menuitem", { name: "SQL Worksheet" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT}/worksheet$`));
  await expect(page.getByRole("heading", { level: 1, name: "SQL Worksheet" })).toBeVisible();
  await expect(editor(page)).toBeVisible();
}

async function typeSql(page: Page, sql: string) {
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  if (sql) await page.keyboard.insertText(sql);
}

let stub: Stub;

test.beforeEach(async ({ page }) => {
  await collectCspViolations(page);
  stub = await stubStack(page);
});

test.describe("SQL Worksheet", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`/projects/${PROJECT}`);
    await expect(page.getByRole("banner").getByTitle("Shop", { exact: true })).toBeVisible();
  });

  test("Ctrl+Enter runs the statement at the cursor; the grid shows types, rows and NULL", async ({
    page,
  }) => {
    await openWorksheet(page);
    await expect(main(page)).toContainText("Revision 2");
    await expect(main(page)).toContainText("Shop");
    await expectNoA11yViolations(page);

    await typeSql(page, "SELECT 1;\nSELECT id, name FROM person ORDER BY id");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(main(page).getByRole("group", { name: "Query status" })).toContainText(
      "Succeeded",
    );
    expect(stub.bodies.at(-1)?.sql).toBe("SELECT id, name FROM person ORDER BY id");
    await expect(main(page).getByRole("group", { name: "Query status" })).toContainText("3 rows");
    await expect(main(page).getByRole("group", { name: "Query status" })).toContainText("7 ms");
    await expect(grid(page).getByRole("columnheader").first()).toContainText("integer");
    await expect(grid(page).getByRole("row").nth(2)).toContainText("NULL");
    await expect(main(page).getByRole("status").filter({ hasText: "Query finished" })).toHaveText(
      "Query finished: 3 rows · 7 ms.",
    );
    await expectNoA11yViolations(page);

    // A selection runs just the selection.
    await page.keyboard.press("Escape");
    await editor(page).click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("Shift+End");
    await main(page).getByRole("button", { name: "Run", exact: true }).click();
    await expect.poll(() => stub.bodies.at(-1)?.sql).toBe("SELECT 1;");

    expect(await cspViolations(page)).toEqual([]);

    // Leaving the page ends the session.
    await main(page).getByRole("button", { name: "Back to editor" }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT}$`));
    await expect.poll(ended).toHaveLength(1);
  });

  test("the object explorer shows keys and inserts names and a SELECT", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "");
    const tree = explorer(page);
    await expect(tree.getByRole("treeitem", { name: "public, schema" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // Keyboard: open "person" and insert its primary-key column.
    await tree.getByRole("treeitem", { name: "public, schema" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(tree.getByRole("treeitem", { name: "person, table" })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await expect(tree.getByRole("treeitem", { name: "id, integer, primary key" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(editor(page)).toHaveText("id");

    // A foreign key names its table; a click inserts the name.
    await tree.getByRole("treeitem", { name: "orders, table" }).press("ArrowRight");
    const fk = tree.getByRole("treeitem", { name: "person_id, integer, foreign key to person" });
    await fk.click();
    await expect(editor(page)).toHaveText("idperson_id");

    // A double-click on a table inserts a SELECT.
    await typeSql(page, "");
    await tree.getByRole("treeitem", { name: "orders, table" }).dblclick();
    await expect(editor(page)).toHaveText("SELECT * FROM orders LIMIT 100");

    // Search filters the tree.
    await main(page).getByRole("searchbox", { name: "Search objects" }).fill("person_id");
    await expect(tree.getByRole("treeitem", { name: "person, table" })).toHaveCount(0);
    await expect(fk).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test("a refusal shows its reason and marks its position in the statement", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT 1;\nSELECT * FROM pg_catalog.pg_roles");
    await main(page).getByRole("button", { name: "Run", exact: true }).click();
    const error = main(page).getByRole("region", { name: "Query error" });
    await expect(error).toContainText("line 1, column 15");
    await expect(error).toContainText("pg_catalog.pg_roles is not one of them");
    await expect(main(page).getByRole("group", { name: "Query status" })).toContainText("Failed");
    await expect(page.locator("[data-testid=sql-editor] .cm-sf-refused")).toHaveText("pg_catalog");
    await expect(
      main(page).getByRole("status").filter({ hasText: "The query didn't run" }),
    ).toHaveCount(1);
    await expectNoA11yViolations(page);
    expect(await cspViolations(page)).toEqual([]);
  });

  test("Run becomes Cancel while a query runs", async ({ page }) => {
    await openWorksheet(page);
    stub.hold.active = true;
    await main(page).getByRole("button", { name: "Run", exact: true }).click();
    const cancel = main(page).getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeVisible();
    await expect(main(page).getByRole("group", { name: "Query status" })).toContainText("Running");
    await expectNoA11yViolations(page);
    await cancel.click();
    const queryId = stub.bodies.at(-1)?.queryId;
    await expect.poll(() => stub.calls).toContain(`DELETE /${SESSION}/queries/${queryId}`);
    stub.hold.release?.();
    await expect(main(page).getByRole("region", { name: "Query error" })).toContainText(
      "The query was cancelled.",
    );
    await expect(main(page).getByRole("group", { name: "Query status" })).toContainText(
      "Cancelled",
    );
    await expect(main(page).getByRole("button", { name: "Run", exact: true })).toBeVisible();
  });

  test("keyboard: Tab indents in the editor; Escape then Tab leaves it; splitters resize", async ({
    page,
  }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT 1");
    await page.keyboard.press("Tab");
    await expect(editor(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    await expect(editor(page)).not.toBeFocused();
    const splitter = main(page).getByRole("separator", { name: "Resize the editor" });
    await expect(splitter).toBeFocused();
    const before = Number(await splitter.getAttribute("aria-valuenow"));
    await page.keyboard.press("ArrowUp");
    await expect(splitter).toHaveAttribute("aria-valuenow", String(before - 16));
    const side = main(page).getByRole("separator", { name: "Resize the object explorer" });
    await side.focus();
    await page.keyboard.press("Home");
    await expect(side).toHaveAttribute("aria-valuenow", "180");
    // Ctrl+Enter also runs from outside the editor.
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect.poll(() => stub.bodies.at(-1)?.sql).toBe("SELECT 1");
  });

  test("worksheet tabs: new, rename and close, each with its own SQL", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT 'first'");
    await main(page).getByRole("button", { name: "New worksheet" }).click();
    await expect(worksheetTab(page, "Worksheet 2")).toHaveAttribute("aria-selected", "true");
    await typeSql(page, "SELECT 'second'");
    await main(page).getByRole("button", { name: "Rename Worksheet 2" }).click();
    const rename = page.getByRole("dialog", { name: "Rename worksheet" });
    await rename.getByRole("textbox", { name: "Name" }).fill("Totals");
    await rename.getByRole("button", { name: "Rename" }).click();
    await expect(worksheetTab(page, "Totals")).toBeVisible();

    await worksheetTab(page, "Totals").focus();
    await page.keyboard.press("ArrowLeft");
    await expect(worksheetTab(page, "Worksheet 1")).toBeFocused();
    await expect(editor(page)).toHaveText("SELECT 'first'");
    await worksheetTab(page, "Totals").click();
    await expect(editor(page)).toHaveText("SELECT 'second'");
    await expectNoA11yViolations(page);

    await main(page).getByRole("button", { name: "Close Totals" }).click();
    await expect(worksheetTab(page, "Totals")).toHaveCount(0);
    await expect(editor(page)).toHaveText("SELECT 'first'");
  });

  test("results: sort, copy, column stats and Download CSV", async ({ page, browserName }) => {
    if (browserName === "chromium")
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await openWorksheet(page);
    await typeSql(page, "SELECT id, name FROM person");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(results(page)).toBeVisible();

    // Sorting the loaded rows: descending on the second click.
    const idHeader = grid(page).getByRole("columnheader").first();
    await idHeader.getByRole("button").click();
    await expect(idHeader).toHaveAttribute("aria-sort", "ascending");
    await idHeader.getByRole("button").click();
    await expect(idHeader).toHaveAttribute("aria-sort", "descending");
    await expect(grid(page).getByRole("row").nth(1)).toContainText("3");

    // Keyboard: into the grid, then copy the cell.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowRight");
    const selected = grid(page).locator('[role="gridcell"][aria-selected="true"]');
    await expect(selected).toBeFocused();
    await expect(selected).toHaveText("NULL");
    if (browserName === "chromium") {
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ControlOrMeta+c");
      await expect(
        main(page).getByRole("status").filter({ hasText: "Copied the cell." }),
      ).toHaveCount(1);
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Ana");
      await results(page).getByRole("button", { name: "Copy row" }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("1\tAna");
    }

    await results(page).getByRole("button", { name: "Column stats" }).click();
    const stats = main(page).getByRole("complementary", { name: "Column stats for name" });
    await expect(stats).toContainText("Nulls");
    await expect(stats).toContainText("1 (33.3%)");
    await expectNoA11yViolations(page);

    const download = page.waitForEvent("download");
    await main(page).getByRole("button", { name: "Download CSV" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("Shop-Worksheet-1.csv");
    const stream = await file.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString("utf8")).toBe("id,name\r\n3,NULL\r\n2,\r\n1,Ana\r\n");
    expect(await cspViolations(page)).toEqual([]);
  });

  test("Query details and History", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT id FROM person");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(results(page)).toBeVisible();
    await typeSql(page, "SELECT * FROM pg_catalog.pg_roles");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(main(page).getByRole("region", { name: "Query error" })).toBeVisible();

    const output = main(page).getByRole("tablist", { name: "Query output" });
    await output.getByRole("tab", { name: "Query details" }).click();
    const details = main(page).getByRole("tabpanel", { name: "Query details" });
    await expect(details).toContainText("QUERY_NOT_ALLOWED");
    await expect(details).toContainText("Line 1, column 15");
    await expect(details).toContainText(stub.bodies.at(-1)!.queryId);
    await expectNoA11yViolations(page);

    await page.keyboard.press("ArrowRight");
    await expect(output.getByRole("tab", { name: /History/ })).toBeFocused();
    const history = main(page).getByRole("tabpanel", { name: /History/ });
    await expect(history.getByRole("row")).toHaveCount(3);
    await expect(history.getByRole("row").nth(1)).toContainText("Failed");
    await expect(history.getByRole("row").nth(2)).toContainText("Succeeded");
    await expectNoA11yViolations(page);
    await history
      .getByRole("button", { name: "Open in a new worksheet: SELECT id FROM person" })
      .click();
    await expect(worksheetTab(page, "Worksheet 2")).toHaveAttribute("aria-selected", "true");
    await expect(editor(page)).toHaveText("SELECT id FROM person");
  });

  test("End session offers a new one, and the SQL is kept", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT name FROM person");
    await main(page).getByRole("button", { name: "End session" }).click();
    await expect(
      main(page).getByRole("region", { name: "Worksheet session" }).getByRole("status"),
    ).toHaveText("This worksheet session has ended.");
    await expectNoA11yViolations(page);
    await main(page).getByRole("button", { name: "Start a new session" }).click();
    await expect(editor(page)).toContainText("SELECT name FROM person");
  });
});

test("the dashboard opens a schema's SQL Worksheet", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Actions for Shop" }).click();
  await page.getByRole("menuitem", { name: "Open SQL Worksheet" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT}/worksheet$`));
  await expect(editor(page)).toBeVisible();
  await expect(explorer(page).getByRole("treeitem", { name: "person, table" })).toBeVisible();
  await expectNoA11yViolations(page);
  expect(await cspViolations(page)).toEqual([]);
});
