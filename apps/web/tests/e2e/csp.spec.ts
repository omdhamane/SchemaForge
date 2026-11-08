import { expect, test, type Locator, type Page } from "@playwright/test";
import { contentSecurityPolicy } from "../../security/policy";
import { expectNoA11yViolations } from "./support/a11y";
import { installFsAccessFake, stageFile } from "./support/fsAccessFake";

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
      list.push(
        `${event.effectiveDirective} blocked ${event.blockedURI}` +
          (event.sample ? ` (${event.sample.slice(0, 60)})` : ""),
      );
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
  // Feature 002 T023: the meta tag is derived from the single policy source.
  expect(csp).toBe(contentSecurityPolicy("meta"));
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

/**
 * T098b — every dialog and overlay opens without a CSP violation. Overlay libraries may inject
 * inline `<style>` elements (e.g. scroll locks), which `style-src 'self'` blocks. The app has no
 * Radix Select or Tooltip: lists are native `<select>` elements and hints use `title`, so those are
 * covered by changing a native select and by the menus below.
 */
test.describe("overlays open with zero CSP violations", () => {
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
  const table = (page: Page) => canvas(page).locator("[data-table-id]").first();

  let consoleViolations: string[];
  test.beforeEach(async ({ page }) => {
    consoleViolations = await collectCspViolations(page);
    await installFsAccessFake(page);
    await page.goto("/");
  });

  async function createTable(page: Page) {
    await page
      .getByRole("complementary", { name: "Modeling Tools" })
      .getByRole("button", { name: "Table" })
      .click();
    await expect(table(page)).toBeVisible();
  }

  /** Overlay effects run after opening; give violations time to be reported, then check. */
  async function expectClean(page: Page, overlay: Locator) {
    await expect(overlay).toBeVisible();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 250))),
    );
    expect(await pageViolations(page)).toEqual([]);
    expect(consoleViolations).toEqual([]);
    await expectNoA11yViolations(page);
  }

  test("create relationship dialog (and its native selects)", async ({ page }) => {
    await createTable(page);
    await table(page).press("r");
    const dialog = page.getByRole("dialog", { name: "Create relationship" });
    await dialog.getByRole("combobox", { name: "On delete" }).selectOption("CASCADE");
    await expectClean(page, dialog);
  });

  test("delete confirmation", async ({ page }) => {
    await createTable(page);
    // Empty tables are deleted without asking; a column makes the confirmation appear.
    await page
      .getByRole("complementary", { name: "Properties" })
      .getByRole("button", { name: "Add column" })
      .click();
    await table(page).press("Delete");
    await expectClean(page, page.getByRole("alertdialog"));
  });

  test("unsaved changes", async ({ page }) => {
    await createTable(page);
    await table(page).focus();
    await page.keyboard.press(`${mod}+Alt+N`);
    await expectClean(page, page.getByRole("alertdialog"));
  });

  test("message dialog", async ({ page }) => {
    await stageFile(page, "broken.json", "{");
    await page.keyboard.press(`${mod}+O`);
    await expectClean(page, page.getByRole("alertdialog", { name: /broken\.json/ }));
  });

  test("keyboard shortcuts dialog", async ({ page }) => {
    await page.getByRole("banner").getByRole("button", { name: "Keyboard shortcuts" }).click();
    await expectClean(page, page.getByRole("dialog", { name: "Keyboard shortcuts" }));
  });

  test("command palette", async ({ page }) => {
    await page.keyboard.press(`${mod}+K`);
    await expectClean(page, page.getByRole("dialog", { name: "Command palette" }));
  });

  test("File dropdown menu", async ({ page }) => {
    await page.getByRole("button", { name: "File menu" }).click();
    await expectClean(page, page.getByRole("menu"));
  });
});
