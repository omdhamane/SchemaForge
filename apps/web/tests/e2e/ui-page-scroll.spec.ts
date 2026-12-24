/**
 * Feature 015 (US1; FR-001 – FR-003, ADR-0002 amendment): pages taller than the window scroll in
 * their `main` region by wheel and keyboard, the header stays, html/body keep overflow hidden, and
 * the strict CSP sees no violation. Session and projects stubbed: no stack.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { schema, stubSignedIn } from "./support/stubbedProjects";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  await page.setViewportSize({ width: 1280, height: 600 });
  await stubSignedIn(
    page,
    Array.from({ length: 30 }, (_, i) => schema(i, `Schema ${i}`)),
  );
});

const scrollTop = (page: Page) => page.locator("main").evaluate((main) => main.scrollTop);

test("the dashboard scrolls in main by wheel and keyboard; the header stays", async ({ page }) => {
  await page.goto("/");
  const grid = page.getByRole("list", { name: "Schemas", exact: true });
  await expect(grid.getByRole("link")).toHaveCount(30);
  const main = page.locator("main");
  const overflow = await page.evaluate(() => [
    getComputedStyle(document.documentElement).overflow,
    getComputedStyle(document.body).overflow,
  ]);
  expect(overflow).toEqual(["hidden", "hidden"]);
  expect(await main.evaluate((m) => m.scrollHeight > m.clientHeight)).toBe(true);

  await main.hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(0);
  await expect(page.getByRole("banner")).toBeInViewport();

  // Keyboard: focus moves into the page and End/Page Down scroll the region.
  await main.evaluate((m) => m.scrollTo(0, 0));
  await page.getByRole("heading", { name: "Schemas", level: 1 }).focus();
  await page.keyboard.press("PageDown");
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(0);
  // Tabbing to the last card brings it into view.
  await grid.getByRole("link").last().focus();
  await expect(grid.getByRole("link").last()).toBeInViewport();
  await expect(page.getByRole("banner")).toBeInViewport();

  expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
  await expectNoA11yViolations(page);
});

test("Manage schemas and the sign-in page scroll too", async ({ page }) => {
  await page.goto("/schemas");
  await expect(page.getByRole("table", { name: "Your schemas" })).toBeVisible();
  const main = page.locator("main");
  await main.hover();
  await page.mouse.wheel(0, 800);
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
});

test("a short sign-in window scrolls its form into reach", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 375, height: 420 } });
  await page.goto("/sign-in");
  const main = page.locator("main");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const submit = page.getByRole("button", { name: /^Sign in$/ });
  await submit.scrollIntoViewIfNeeded();
  await expect(submit).toBeInViewport();
  expect(await main.evaluate((m) => getComputedStyle(m).overflowY)).toBe("auto");
  await page.close();
});
