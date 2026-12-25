/**
 * Feature 018 (US1 – US3; FR-050 – FR-054): "SQL Worksheet…" starts a worksheet session for the
 * saved project; the CodeMirror editor (lazy, in a shadow root) runs a query with Ctrl+Enter and
 * the grid shows columns, types, rows, NULL and the count; a refusal shows its reason and marks
 * its position; Run becomes Cancel while a query runs; Escape then Tab leaves the editor; closing
 * ends the session. The session, the project and the sandbox are stubbed: no stack. Runs under
 * the production CSP with zero violations, with axe checks in every state.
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
    ],
    foreignKeys: [],
  },
  layout: {
    tables: { [ids("tbl", 1)]: { x: 96, y: 64 } },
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
  await page.route(`**/api/v1/projects/${PROJECT}`, (route) =>
    json(route, 200, {
      id: PROJECT,
      name: "Shop",
      archived: false,
      createdAt: "2026-12-25T09:00:00.000Z",
      updatedAt: "2026-12-25T09:30:00.000Z",
      latestRevision: 2,
    }),
  );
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

const dialog = (page: Page) => page.getByRole("dialog", { name: "SQL Worksheet" });
const editor = (page: Page) => dialog(page).getByRole("textbox", { name: "SQL query" });

async function openWorksheet(page: Page) {
  await page.getByRole("button", { name: "File menu" }).click();
  await page.getByRole("menuitem", { name: "SQL Worksheet…" }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(editor(page)).toBeVisible();
}

async function typeSql(page: Page, sql: string) {
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.keyboard.insertText(sql);
}

let stub: Stub;

test.beforeEach(async ({ page }) => {
  await collectCspViolations(page);
  stub = await stubStack(page);
  await page.goto(`/projects/${PROJECT}`);
  await expect(page.getByRole("banner").getByTitle("Shop", { exact: true })).toBeVisible();
});

test.describe("SQL Worksheet", () => {
  test("runs a query with Ctrl+Enter and shows columns, types, rows and NULL", async ({ page }) => {
    await openWorksheet(page);
    await expect(dialog(page)).toContainText("revision 2");
    await expect(dialog(page)).toContainText("Tables: person");
    await expectNoA11yViolations(page);

    await typeSql(page, "SELECT id, name FROM person ORDER BY id");
    await page.keyboard.press("ControlOrMeta+Enter");
    const results = dialog(page).getByRole("region", { name: "Results" });
    await expect(results).toContainText("3 rows · 7 ms.");
    const grid = results.getByRole("table");
    await expect(grid.getByRole("columnheader").first()).toContainText("integer");
    await expect(grid.getByRole("row").nth(2)).toContainText("NULL");
    expect(stub.bodies.at(-1)?.sql).toBe("SELECT id, name FROM person ORDER BY id");
    await expectNoA11yViolations(page);

    // The rows region is reachable by keyboard.
    await dialog(page).getByRole("region", { name: "Result rows" }).focus();
    await expect(dialog(page).getByRole("region", { name: "Result rows" })).toBeFocused();

    expect(await cspViolations(page)).toEqual([]);

    // Closing ends the session.
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect.poll(() => stub.calls.filter((c) => c === `DELETE /${SESSION}`)).toHaveLength(1);
  });

  test("a refusal shows its reason and position, and is announced", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT * FROM pg_catalog.pg_roles");
    await dialog(page).getByRole("button", { name: "Run" }).click();
    const error = dialog(page).getByRole("region", { name: "Query error" });
    await expect(error).toContainText("line 1, column 15");
    await expect(error).toContainText("pg_catalog.pg_roles is not one of them");
    await expect(dialog(page).locator("[data-testid=sql-editor] .cm-sf-refused")).toHaveText(
      "pg_catalog",
    );
    await expect(dialog(page).getByRole("status").last()).toContainText("The query didn't run");
    await expectNoA11yViolations(page);
    expect(await cspViolations(page)).toEqual([]);
  });

  test("Run becomes Cancel while a query runs", async ({ page }) => {
    await openWorksheet(page);
    stub.hold.active = true;
    await dialog(page).getByRole("button", { name: "Run" }).click();
    const cancel = dialog(page).getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeVisible();
    await expectNoA11yViolations(page);
    await cancel.click();
    const queryId = stub.bodies.at(-1)?.queryId;
    await expect.poll(() => stub.calls).toContain(`DELETE /${SESSION}/queries/${queryId}`);
    stub.hold.release?.();
    await expect(dialog(page).getByRole("region", { name: "Query error" })).toContainText(
      "The query was cancelled.",
    );
    await expect(dialog(page).getByRole("button", { name: "Run" })).toBeVisible();
  });

  test("keyboard: Tab indents in the editor; Escape then Tab leaves it", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT 1");
    await page.keyboard.press("Tab");
    await expect(editor(page)).toBeFocused();
    await page.keyboard.press("Escape");
    // The dialog stays open: Escape went to the editor's escape hatch first.
    await page.keyboard.press("Tab");
    await expect(editor(page)).not.toBeFocused();
    await expect(dialog(page).getByRole("button", { name: "Run" })).toBeFocused();
  });

  test("End session offers a new one, and the SQL is kept", async ({ page }) => {
    await openWorksheet(page);
    await typeSql(page, "SELECT name FROM person");
    await dialog(page).getByRole("button", { name: "End session" }).click();
    await expect(dialog(page).getByRole("status").first()).toHaveText(
      "This worksheet session has ended.",
    );
    await dialog(page).getByRole("button", { name: "Start a new session" }).click();
    await expect(editor(page)).toContainText("SELECT name FROM person");
    await expectNoA11yViolations(page);
  });
});
