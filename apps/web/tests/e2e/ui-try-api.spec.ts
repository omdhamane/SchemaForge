/**
 * Feature 013 (US1 – US4; FR-001, FR-005, FR-030 – FR-036): "Try API…" starts an API session for
 * the saved project, the playground sends a request and shows the status, the time and the JSON,
 * Download OpenAPI saves the file, and closing ends the session. The session, the project and the
 * sandbox API are stubbed: no stack. Runs under the production CSP, with axe checks.
 */
import { expect, test, type Page, type Route } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";

const PROJECT = "0b6f2a4e-6f1d-4c55-9a51-3d1f9d2a7c10";
const SESSION = "5c1e9a8b-2f6d-4f0a-8c3e-7b9d1a2e4f60";
const json = (route: Route, status: number, body: unknown, headers: Record<string, string> = {}) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body), headers });

const ids = (kind: string, n: number) => `${kind}_01JDA${String(n).padStart(21, "0")}`;
const model = {
  formatVersion: 1,
  dialect: "postgresql",
  schema: {
    tables: [
      {
        id: ids("tbl", 1),
        name: "person",
        columns: [
          {
            id: ids("col", 1),
            name: "id",
            dataType: "integer",
            length: null,
            precision: null,
            scale: null,
            nullable: false,
            default: null,
            identity: true,
          },
          {
            id: ids("col", 2),
            name: "name",
            dataType: "varchar",
            length: 40,
            precision: null,
            scale: null,
            nullable: false,
            default: null,
            identity: false,
          },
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

const apiSession = {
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
      path: "person",
      primaryKey: ["id"],
      columns: [
        { name: "id", type: "integer", nullable: false, generated: true },
        { name: "name", type: "character varying(40)", nullable: false, generated: false },
      ],
    },
  ],
  limits: {
    requestTimeoutMs: 5000,
    maxRequestBytes: 65536,
    maxResponseBytes: 262144,
    maxRows: 100,
    requestsPerMinute: 120,
  },
};

async function stubStack(page: Page) {
  const calls: string[] = [];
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
      createdAt: "2026-12-20T09:00:00.000Z",
      updatedAt: "2026-12-20T09:30:00.000Z",
      latestRevision: 2,
    }),
  );
  await page.route(`**/api/v1/projects/${PROJECT}/revisions/2/document`, (route) =>
    json(route, 200, model),
  );
  await page.route(`**/api/v1/projects/${PROJECT}/api-sessions**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    calls.push(`${request.method()} ${url.pathname.replace(/^.*api-sessions/, "")}${url.search}`);
    if (request.method() === "POST" && url.pathname.endsWith("/api-sessions"))
      return json(route, 201, apiSession);
    if (request.method() === "DELETE") return route.fulfill({ status: 204 });
    if (url.pathname.endsWith("/openapi.json"))
      return json(route, 200, { openapi: "3.1.0", info: { title: "Shop" } });
    if (url.pathname.endsWith("/rest/person") && request.method() === "GET")
      return json(
        route,
        200,
        { items: [{ id: 1, name: "Ana" }], limit: 5, offset: 0, hasMore: false },
        { "server-timing": "api;dur=4" },
      );
    if (url.pathname.endsWith("/rest/person") && request.method() === "POST")
      return json(route, 409, {
        code: "CONSTRAINT_VIOLATION",
        message: "The row breaks a constraint.",
        correlationId: "e2e",
      });
    return json(route, 404, { code: "NOT_FOUND", message: "Not found.", correlationId: "e2e" });
  });
  return calls;
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Try API" });

async function openTryApi(page: Page) {
  await page.getByRole("button", { name: "File menu" }).click();
  await page.getByRole("menuitem", { name: "Try API…" }).click();
  await expect(dialog(page)).toBeVisible();
}

let calls: string[] = [];

test.beforeEach(async ({ page }) => {
  calls = await stubStack(page);
  await page.goto(`/projects/${PROJECT}`);
  await expect(page.getByRole("banner").getByTitle("Shop", { exact: true })).toBeVisible();
});

test.describe("Try API", () => {
  test("starts a session, sends a list request and shows status, time and JSON", async ({
    page,
  }) => {
    await openTryApi(page);

    await expect(dialog(page)).toContainText("revision 2");
    const endpoint = dialog(page).getByLabel("Endpoint");
    await expect(endpoint).toHaveValue("person:list");
    await dialog(page).getByLabel("Query parameters").fill("name.ilike=a%&limit=5");
    await expectNoA11yViolations(page);

    await dialog(page).getByRole("button", { name: "Send" }).click();
    const response = dialog(page).getByRole("region", { name: "Response" });
    await expect(response).toContainText("200 OK");
    await expect(response).toContainText(/\d+ ms/);
    await expect(response.getByLabel("Response body")).toContainText('"name": "Ana"');
    expect(calls).toContain("GET /" + SESSION + "/rest/person?name.ilike=a%25&limit=5");
    await expectNoA11yViolations(page);

    // A refused create shows the error JSON; Ctrl+Enter sends from the body.
    await endpoint.selectOption("person:create");
    const body = dialog(page).getByLabel("JSON body");
    await expect(body).toHaveValue(/"name": ""/);
    await body.focus();
    await page.keyboard.press("Control+Enter");
    await expect(response).toContainText("409 Conflict");
    await expect(response.getByLabel("Response body")).toContainText("CONSTRAINT_VIOLATION");

    // Download OpenAPI saves the file.
    const download = page.waitForEvent("download");
    await dialog(page).getByRole("button", { name: "Download OpenAPI" }).click();
    expect((await download).suggestedFilename()).toBe("schemaforge-api-r2.openapi.json");

    // Closing ends the session.
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect.poll(() => calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(1);
  });

  test("End session keeps the dialog open and offers a new session", async ({ page }) => {
    await openTryApi(page);
    await expect(dialog(page).getByLabel("Endpoint")).toBeVisible();
    await dialog(page).getByRole("button", { name: "End session" }).click();
    await expect(dialog(page).getByRole("status").first()).toHaveText(
      "This API session has ended.",
    );
    await expect(dialog(page).getByRole("button", { name: "Start a new session" })).toBeVisible();
    expect(calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(1);
    await expectNoA11yViolations(page);
  });
});
