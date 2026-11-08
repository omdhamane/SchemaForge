/**
 * T013 — HTTP surface of the web container (feature 002, FR-009, FR-014;
 * specs/002-local-compose-stack/contracts/http-surface.md#endpoints). Container only: the preview
 * server has no health endpoints and different caching.
 */
import { expect, test } from "@playwright/test";

// Playwright requires an object pattern for the fixtures argument, even when none are used.
// eslint-disable-next-line no-empty-pattern
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "container", "web container only (feature 002)");
});

test("/health/live reports the process is up and identifies SchemaForge, as JSON", async ({
  request,
}) => {
  const response = await request.get("/health/live");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/^application\/json/);
  // T021a: the identifying body lets tools tell the editor apart from another program on the port.
  expect(await response.json()).toEqual({ status: "ok", service: "schemaforge-web" });
});

test("/health/ready reports the editor files are present, as JSON", async ({ request }) => {
  const response = await request.get("/health/ready");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/^application\/json/);
  expect(await response.json()).toEqual({ status: "ready" });
});

test("a missing path is 404: not the editor page and not a directory listing", async ({
  request,
}) => {
  const response = await request.get("/does-not-exist");
  expect(response.status()).toBe(404);
  const body = await response.text();
  expect(body).not.toContain("SchemaForge");
  expect(body).not.toMatch(/<a href=|Index of/i);
  const assets = await request.get("/assets/");
  expect(assets.status()).toBe(404);
});

test("the editor page is revalidated on every load; hashed assets are cached long-term", async ({
  page,
  request,
}) => {
  const pageResponse = await request.get("/");
  expect(pageResponse.status()).toBe(200);
  expect(pageResponse.headers()["cache-control"]).toBe("no-cache");

  await page.goto("/");
  const script = await page
    .locator('script[type="module"][src^="/assets/"]')
    .first()
    .getAttribute("src");
  expect(script).toMatch(/^\/assets\/.+-[A-Za-z0-9_-]{8,}\.js$/);
  const asset = await request.get(script!);
  expect(asset.status()).toBe(200);
  expect(asset.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
  expect(asset.headers()["content-type"]).toMatch(/javascript/);
});
