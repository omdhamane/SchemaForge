import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** WCAG 2.0–2.2 A and AA rule tags (FR-091, Constitution VIII.1). */
const WCAG_AA_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * Fails the test if axe-core finds any WCAG A/AA violation on the current page.
 * Automated checks cover only part of WCAG; manual review is still required (SC-007).
 *
 * Firefox uses AxeBuilder's legacy mode (T106a). By default AxeBuilder runs `axe.runPartial` in
 * the page, then opens a second, blank page for `axe.finishRun` and closes it again. Under load,
 * Playwright's Firefox intermittently stalls on that `context.newPage()` / `close()` (measured: 10
 * of 48 runs > 25 s at 8 workers, p90 18 s; Chromium max 1.4 s), and the whole automation
 * connection freezes with it. Legacy mode runs `axe.run` in the page and opens no second page
 * (48 of 48 passed under the same load). Its only limitation, no cross-origin iframes, does not
 * apply: the editor has no iframes, so coverage is unchanged.
 */
export async function expectNoA11yViolations(page: Page): Promise<void> {
  const firefox = page.context().browser()?.browserType().name() === "firefox";
  const results = await new AxeBuilder({ page })
    .withTags(WCAG_AA_TAGS)
    .setLegacyMode(firefox)
    .analyze();
  const summary = results.violations.map(
    (violation) =>
      `${violation.id} (${violation.impact ?? "unknown"}): ${violation.help} — ${violation.nodes
        .map((node) => node.target.join(" "))
        .join(", ")}`,
  );
  expect(summary, "axe-core WCAG A/AA violations").toEqual([]);
}
