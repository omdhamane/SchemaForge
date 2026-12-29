/**
 * Features 018 and 019: the full-page SQL Worksheet. File → "SQL Worksheet…" (or the dashboard
 * card) opens `/projects/{id}/worksheet` and starts a worksheet session; Ctrl+Enter runs the
 * statement at the cursor; the explorer inserts names and SELECTs; tabs keep their own SQL; the
 * results grid sorts, copies, shows column stats and downloads CSV; Query details and History;
 * a refusal shows its reason and marks its position; Run becomes Cancel; leaving ends the session.
 * The session, the project and the sandbox are stubbed: no stack. Runs under the production CSP
 * with zero violations, with axe checks in every state.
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
  const project = {
    id: PROJECT,
    name: "Shop",
    archived: false,
    createdAt: "2026-12-25T09:00:00.000Z",
    updatedAt: "2026-12-25T09:30:00.000Z",
    latestRevision: 2,
  };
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
const explorer = (page: Page) => main(page).getByRole("navigation", { name: "Object explorer" });
const results = (page: Page) => main(page).getByRole("region", { name: "Results" });
const statusBar = (page: Page) => main(page).getByTestId("status-bar");
const outputTab = (page: Page, name: string | RegExp) =>
  main(page).getByRole("tablist", { name: "Query output" }).getByRole("tab", { name });

async function openWorksheet(page: Page) {
  await page.getByRole("button", { name: "File menu" }).click();
  await page.getByRole("menuitem", { name: "SQL Worksheet…" }).click();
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

test.describe("SQL Worksheet page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`/projects/${PROJECT}`);
    await expect(page.getByRole("banner").getByTitle("Shop", { exact: true })).toBeVisible();
  });

  test("runs the statement at the cursor with Ctrl+Enter; leaving ends the session", async ({
    page,
  }) => {
    await openWorksheet(page);
    await expect(main(page).getByTestId("schema-context")).toContainText("Shop");
    await expect(main(page).getByTestId("schema-context")).toContainText("revision 2");
    await expect(
      explorer(page).getByRole("treeitem", { name: "person", exact: true }),
    ).toBeVisible();
    await expect(page).toHaveTitle("SQL Worksheet · Shop — SchemaForge");
    await expectNoA11yViolations(page);

    await typeSql(page, "SELECT 1;\nSELECT id, name FROM person ORDER BY id;");
    // The cursor is at the end, in the second statement.
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(statusBar(page).getByTestId("status-chip")).toHaveText("Succeeded");
    await expect(statusBar(page)).toContainText("3 rows");
    await expect(statusBar(page)).toContainText("7 ms");
    expect(stub.bodies.at(-1)?.sql).toBe("SELECT id, name FROM person ORDER BY id;");
    const grid = results(page).getByRole("table");
    await expect(grid.getByRole("columnheader").nth(1)).toContainText("integer");
    await expect(grid.getByRole("row").nth(2)).toContainText("NULL");
    await expect(main(page).locator("[data-testid=sql-editor] .cm-sf-current")).toHaveCount(1);
    await expectNoA11yViolations(page);

    // The rows region is reachable by keyboard.
    await main(page).getByRole("region", { name: "Result rows" }).focus();
    await expect(main(page).getByRole("region", { name: "Result rows" })).toBeFocused();
    expect(await cspViolations(page)).toEqual([]);

    // Back to the editor ends the session.
    await main(page).getByRole("link", { name: "Editor" }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT}$`));
    await expect.poll(() => stub.calls.filter((c) => c === `DELETE /${SESSION}`)).toHaveLength(1);
  });

  test("Run sends the selection when there is one", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT 1; SELECT name FROM person;");
    // Select "SELECT 1" (8 characters) from the start of the line.
    await page.keyboard.press("Home");
    for (let i = 0; i < 8; i += 1) await page.keyboard.press("Shift+ArrowRight");
    await main(page).getByRole("button", { name: "Run" }).click();
    await expect.poll(() => stub.bodies.at(-1)?.sql).toBe("SELECT 1");
  });

  test("explorer: keys, search, click inserts a name, double-click inserts a SELECT", async ({
    page,
  }) => {
    await openWorksheet(page);
    await expect(explorer(page).getByRole("img", { name: "Primary key" }).first()).toBeVisible();
    await explorer(page)
      .getByRole("searchbox", { name: "Search tables and columns" })
      .fill("person_");
    const column = explorer(page).getByRole("treeitem", { name: /^person_id/ });
    await expect(column).toBeVisible();
    await expect(column.getByRole("img", { name: "Foreign key to person" })).toBeVisible();
    await expect(explorer(page).getByRole("treeitem", { name: "person", exact: true })).toHaveCount(
      0,
    );
    await expectNoA11yViolations(page);
    await explorer(page).getByRole("searchbox").fill("");

    await typeSql(page, "");
    await explorer(page).getByRole("treeitem", { name: "person", exact: true }).dblclick();
    await expect(editor(page)).toContainText("SELECT * FROM person LIMIT 100;");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect.poll(() => stub.bodies.at(-1)?.sql).toBe("SELECT * FROM person LIMIT 100;");

    // Keyboard: Enter on a column inserts its name at the cursor.
    await typeSql(page, "SELECT ");
    const nameColumn = explorer(page).getByRole("treeitem", { name: /^name/ });
    await nameColumn.focus();
    await page.keyboard.press("Enter");
    await expect(editor(page)).toContainText("SELECT name");
  });

  test("tabs: new, rename, switch and close; each keeps its own SQL", async ({ page }) => {
    await openWorksheet(page);
    const tabs = main(page).getByRole("tablist", { name: "Worksheets" });
    await typeSql(page, "SELECT 'first'");
    await main(page).getByRole("button", { name: "New worksheet" }).click();
    await expect(tabs.getByRole("tab", { name: "Worksheet 2" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await typeSql(page, "SELECT 'second'");
    await tabs.getByRole("tab", { name: "Worksheet 2" }).dblclick();
    const rename = main(page).getByRole("textbox", { name: "Worksheet name" });
    await rename.fill("Orders report");
    await rename.press("Enter");
    await expect(tabs.getByRole("tab", { name: "Orders report" })).toBeFocused();
    await expectNoA11yViolations(page);

    await tabs.getByRole("tab", { name: "Worksheet 1" }).click();
    await expect(editor(page)).toContainText("SELECT 'first'");
    await tabs.getByRole("tab", { name: "Orders report" }).click();
    await expect(editor(page)).toContainText("SELECT 'second'");

    // Delete closes the focused tab.
    await tabs.getByRole("tab", { name: "Orders report" }).press("Delete");
    await expect(tabs.getByRole("tab")).toHaveCount(1);
    await expect(editor(page)).toContainText("SELECT 'first'");
  });

  test("results: sort, stats, copy, CSV, query details and history", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT id, name FROM person");
    await page.keyboard.press("ControlOrMeta+Enter");
    const grid = results(page).getByRole("table");
    await expect(grid.getByRole("row")).toHaveCount(4);

    // Sort id: ascending, then descending.
    const idHeader = grid.getByRole("columnheader", { name: /^id/ });
    await idHeader.getByRole("button", { name: /sort/ }).click();
    await idHeader.getByRole("button", { name: /sort/ }).click();
    await expect(idHeader).toHaveAttribute("aria-sort", "descending");
    await expect(grid.getByRole("row").nth(1)).toContainText("3");

    // Column stats of the loaded rows.
    await grid.getByRole("button", { name: "Stats for name" }).click();
    const stats = main(page).getByRole("complementary", { name: "Column stats: name" });
    await expect(stats).toContainText("Nulls1");
    await expect(stats).toContainText("Distinct2");
    await expectNoA11yViolations(page);
    await stats.getByRole("button", { name: "Close column stats" }).click();

    // Copy a cell, selected with the keyboard.
    await main(page).getByRole("region", { name: "Result rows" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(main(page).getByRole("button", { name: "Copy cell" })).toBeEnabled();

    // Download CSV of the loaded rows.
    const download = page.waitForEvent("download");
    await statusBar(page).getByRole("button", { name: "Download CSV" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("Shop-Worksheet-1.csv");

    // Query details.
    await outputTab(page, "Query details").click();
    const panel = main(page).getByRole("tabpanel", { name: "Query details" });
    await expect(panel).toContainText("SELECT id, name FROM person");
    await expect(panel.getByRole("region", { name: "Limits applied" })).toContainText(
      "Rows: 10,000",
    );
    await expectNoA11yViolations(page);

    // History: reopen in a new tab.
    await outputTab(page, /History/).click();
    await main(page)
      .getByRole("list", { name: "Query history" })
      .getByRole("button", { name: /SELECT id, name FROM person/ })
      .click();
    await expect(
      main(page).getByRole("tablist", { name: "Worksheets" }).getByRole("tab"),
    ).toHaveCount(2);
    await expect(editor(page)).toContainText("SELECT id, name FROM person");
    expect(await cspViolations(page)).toEqual([]);
  });

  test("a refusal shows its reason and position, and is announced", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT * FROM pg_catalog.pg_roles");
    await main(page).getByRole("button", { name: "Run" }).click();
    const error = main(page).getByRole("region", { name: "Query error" });
    await expect(error).toContainText("line 1, column 15");
    await expect(error).toContainText("pg_catalog.pg_roles is not one of them");
    await expect(statusBar(page).getByTestId("status-chip")).toHaveText("Failed");
    await expect(main(page).locator("[data-testid=sql-editor] .cm-sf-refused")).toHaveText(
      "pg_catalog",
    );
    await expect(main(page).getByRole("status").last()).toContainText("The query didn't run");
    await expectNoA11yViolations(page);
    await outputTab(page, "Query details").click();
    await expect(main(page).getByRole("region", { name: "Error details" })).toContainText(
      "QUERY_NOT_ALLOWED at line 1, column 15",
    );
    expect(await cspViolations(page)).toEqual([]);
  });

  test("Run becomes Cancel while a query runs", async ({ page }) => {
    await openWorksheet(page);
    stub.hold.active = true;
    await main(page).getByRole("button", { name: "Run" }).click();
    const cancel = main(page).getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeVisible();
    await expect(statusBar(page).getByTestId("status-chip")).toHaveText("Running");
    await expectNoA11yViolations(page);
    await cancel.click();
    const queryId = stub.bodies.at(-1)?.queryId;
    await expect.poll(() => stub.calls).toContain(`DELETE /${SESSION}/queries/${queryId}`);
    stub.hold.release?.();
    await expect(main(page).getByRole("region", { name: "Query error" })).toContainText(
      "The query was cancelled.",
    );
    await expect(statusBar(page).getByTestId("status-chip")).toHaveText("Cancelled");
    await expect(main(page).getByRole("button", { name: "Run" })).toBeVisible();
  });

  test("keyboard: Tab indents; Escape then Tab leaves the editor; dividers resize", async ({
    page,
  }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT 1");
    await page.keyboard.press("Tab");
    await expect(editor(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    await expect(editor(page)).not.toBeFocused();
    const divider = main(page).getByRole("separator", { name: "Resize the editor and results" });
    await expect(divider).toBeFocused();
    const before = Number(await divider.getAttribute("aria-valuenow"));
    await page.keyboard.press("ArrowDown");
    await expect(divider).toHaveAttribute("aria-valuenow", String(before + 2));
  });

  test("End session offers a new one, and the SQL is kept", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT name FROM person");
    await main(page).getByRole("button", { name: "End session" }).click();
    await expect(main(page).getByRole("status").first()).toHaveText(
      "This worksheet session has ended.",
    );
    await expectNoA11yViolations(page);
    await main(page).getByRole("button", { name: "Start a new session" }).click();
    await expect(editor(page)).toContainText("SELECT name FROM person");
    await expect(main(page).getByRole("button", { name: "Run" })).toBeEnabled();
  });
});

test("the dashboard card opens the worksheet", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Actions for Shop" }).click();
  await page.getByRole("menuitem", { name: "Open SQL Worksheet" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT}/worksheet$`));
  await expect(editor(page)).toBeVisible();
  await expectNoA11yViolations(page);
  expect(await cspViolations(page)).toEqual([]);
});

test("narrow screens: the explorer sits behind the Objects toggle", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/projects/${PROJECT}/worksheet`);
  await expect(editor(page)).toBeVisible();
  await expect(explorer(page)).toBeHidden();
  await main(page).getByRole("button", { name: "Objects" }).click();
  await expect(explorer(page)).toBeVisible();
  await expectNoA11yViolations(page);
});
