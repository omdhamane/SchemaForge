/**
 * T022 — security headers on every response, compared with the single policy source (feature 002,
 * FR-005 – FR-008, FR-010, FR-015; specs/002-local-compose-stack/contracts/http-surface.md).
 * Runs against the preview server (e2e job) and the web container (`container` project).
 */
import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import { securityHeaders } from "../../security/policy";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Resource paths to check: the page, its main script, the layout worker, a missing path. */
async function servedPaths(request: APIRequestContext): Promise<string[]> {
  const html = await (await request.get("/")).text();
  const script = /<script type="module"[^>]*src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
  expect(script, "main script in index.html").toBeTruthy();
  const code = await (await request.get(script!)).text();
  const worker = /assets\/layout\.worker-[A-Za-z0-9_-]+\.js/.exec(code)?.[0];
  expect(worker, "layout worker referenced from the main script").toBeTruthy();
  return ["/", script!, `/${worker}`, "/does-not-exist"];
}

function expectSecurityHeaders(response: APIResponse, path: string) {
  const headers = response.headers();
  for (const [name, value] of Object.entries(securityHeaders())) {
    expect(headers[name.toLowerCase()], `${name} on ${path}`).toBe(value);
  }
  expect(headers.server, `Server header on ${path}`).toBeUndefined();
  expect(headers["x-powered-by"], `X-Powered-By header on ${path}`).toBeUndefined();
}

test("every served resource carries exactly the policy source's headers", async ({ request }) => {
  for (const path of await servedPaths(request)) {
    expectSecurityHeaders(await request.get(path), path);
  }
});

test("a project link returns the index page with the same headers; other unknown paths stay 404 in the container", async ({
  request,
}) => {
  // Feature 004 (T032; research R12): Caddy and vite preview both fall back to index.html.
  const deepLink = await request.get("/projects/0196f0a0-0000-7000-8000-000000000001");
  expect(deepLink.status()).toBe(200);
  expect(deepLink.headers()["content-type"]).toMatch(/^text\/html/);
  expect(await deepLink.text()).toContain('<div id="root">');
  expectSecurityHeaders(deepLink, "/projects/<id>");
  // vite preview falls back for every path; the web container only for the app's routes.
  if (test.info().project.name === "container") {
    expect((await request.get("/assets/does-not-exist.js")).status()).toBe(404);
    expect((await request.get("/does-not-exist")).status()).toBe(404);
  }
});

test.describe("web container only", () => {
  // Playwright requires an object pattern for the fixtures argument, even when none are used.
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "container", "web container only (feature 002)");
  });

  test("health endpoints carry the same headers", async ({ request }) => {
    for (const path of ["/health/live", "/health/ready"]) {
      expectSecurityHeaders(await request.get(path), path);
    }
  });

  test("a valid X-Request-ID is echoed back; an invalid one is replaced by a UUID", async ({
    request,
  }) => {
    const valid = await request.get("/health/live", { headers: { "X-Request-ID": "abc-123" } });
    expect(valid.headers()["x-request-id"]).toBe("abc-123");
    const invalid = await request.get("/health/live", { headers: { "X-Request-ID": "<script>" } });
    expect(invalid.headers()["x-request-id"]).toMatch(UUID);
    const missing = await request.get("/health/live");
    expect(missing.headers()["x-request-id"]).toMatch(UUID);
  });

  test("error pages reveal no server name or version", async ({ request }) => {
    const response = await request.get("/does-not-exist");
    expect(response.status()).toBe(404);
    expect(await response.text()).not.toMatch(/caddy|nginx|apache|v?\d+\.\d+\.\d+/i);
  });
});
