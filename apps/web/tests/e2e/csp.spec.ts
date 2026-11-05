import { expect, test, type Page } from "@playwright/test";

/**
 * T012 smoke test: the production build (served by `vite preview`) carries the strict CSP, loads
 * without any CSP violation, and elkjs runs in its worker without `eval`
 * (research R1/R7, Constitution IV.8).
 */

async function collectCspViolations(page: Page): Promise<string[]> {
  const violations: string[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (/content security policy|content-security-policy/i.test(text)) violations.push(text);
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const list = ((window as unknown as { __cspViolations?: string[] }).__cspViolations ??= []);
      list.push(`${event.violatedDirective} blocked ${event.blockedURI}`);
    });
  });
  return violations;
}

async function pageViolations(page: Page): Promise<string[]> {
  return page.evaluate(
    () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
  );
}

test("production build ships the strict CSP meta tag", async ({ page }) => {
  await page.goto("/");
  const csp = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute("content");
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("style-src 'self'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).not.toContain("unsafe-eval");
  expect(csp).not.toContain("unsafe-inline");
});

test("server sends the CSP header, so workers are covered too", async ({ request }) => {
  const response = await request.get("/");
  const header = response.headers()["content-security-policy"];
  expect(header).toContain("worker-src 'self' blob:");
  expect(header).not.toContain("unsafe-eval");
});

test("app loads with zero CSP violations", async ({ page }) => {
  const consoleViolations = await collectCspViolations(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "SchemaForge" })).toBeVisible();
  expect(await pageViolations(page)).toEqual([]);
  expect(consoleViolations).toEqual([]);
});

test("elkjs lays out a graph in its worker under the CSP (no eval)", async ({ page }) => {
  const consoleViolations = await collectCspViolations(page);
  await page.goto("/?probe=elk");
  await expect(page.locator("body")).toHaveAttribute("data-probe", /^(ok|error)$/, {
    timeout: 15_000,
  });
  const probeError = await page.locator("body").getAttribute("data-probe-error");
  expect(probeError, "elk worker error").toBeNull();
  await expect(page.locator("body")).toHaveAttribute("data-probe", "ok");
  expect(await pageViolations(page)).toEqual([]);
  expect(consoleViolations).toEqual([]);
});
