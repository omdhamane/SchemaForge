/**
 * Dropdown menus in every state meet WCAG AA contrast (FR-091, VIII.1; @stack): the project
 * actions, account and File menus — open, hovered, keyboard-focused, disabled and destructive —
 * checked by axe once the menu has finished animating, and by a measured contrast ratio.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { newProject, signUp, toDashboard } from "./support/accounts";

/** Waits until the open menu has finished its entry animation. */
async function settled(page: Page): Promise<Locator> {
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect
    .poll(() => menu.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
  return menu;
}

/** Contrast of an element's text against its effective background, opacity included. */
function measuredContrast(item: Locator): Promise<number> {
  return item.evaluate((el) => {
    const parse = (c: string) => {
      const m = /rgba?\(([^)]+)\)/.exec(c);
      if (!m) {
        // oklch()/color() values: let the canvas resolve them to sRGB.
        const ctx = document.createElement("canvas").getContext("2d")!;
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        return [r!, g!, b!, a! / 255] as const;
      }
      const [r, g, b, a = "1"] = m[1]!.split(/[ ,/]+/).filter(Boolean);
      return [Number(r), Number(g), Number(b), Number(a)] as const;
    };
    const over = (top: readonly number[], base: readonly number[]) =>
      [0, 1, 2].map((i) => top[i]! * top[3]! + base[i]! * (1 - top[3]!)).concat(1);
    // Background: composite the ancestors' backgrounds over white.
    const chain: Element[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) chain.unshift(n);
    let bg: number[] = [255, 255, 255, 1];
    let opacity = 1;
    for (const n of chain) {
      const style = getComputedStyle(n);
      bg = over(parse(style.backgroundColor), bg);
      opacity *= Number(style.opacity);
    }
    const [r, g, b, a] = parse(getComputedStyle(el).color);
    // Text: its own alpha and every ancestor's opacity, over the background.
    const fg = over([r, g, b, a * opacity], bg);
    const lum = (c: number[]) => {
      const [R, G, B] = c.slice(0, 3).map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * R! + 0.7152 * G! + 0.0722 * B!;
    };
    const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  });
}

async function checkStates(page: Page, label: string) {
  const menu = await settled(page);
  const items = menu.getByRole("menuitem");
  const first = items.first();
  await expectNoA11yViolations(page);
  expect(await measuredContrast(first), `${label}: default`).toBeGreaterThanOrEqual(4.5);

  await items.last().hover();
  await expect(items.last()).toBeFocused();
  await expectNoA11yViolations(page);
  expect(await measuredContrast(items.last()), `${label}: hover`).toBeGreaterThanOrEqual(4.5);

  await page.keyboard.press("Home");
  await expect(first).toBeFocused();
  await expectNoA11yViolations(page);
  expect(await measuredContrast(first), `${label}: focus`).toBeGreaterThanOrEqual(4.5);

  // Disabled and destructive: no menu item is either today, so apply the attributes the
  // component styles key on (data-disabled, data-variant) to a real item and measure them.
  await items.nth(1).evaluate((el) => el.setAttribute("data-disabled", ""));
  await expectNoA11yViolations(page);
  expect(await measuredContrast(items.nth(1)), `${label}: disabled`).toBeGreaterThanOrEqual(4.5);
  await items.nth(1).evaluate((el) => el.removeAttribute("data-disabled"));

  await first.evaluate((el) => el.setAttribute("data-variant", "destructive"));
  expect(await measuredContrast(first), `${label}: destructive focus`).toBeGreaterThanOrEqual(4.5);
  await items.last().hover();
  expect(await measuredContrast(first), `${label}: destructive`).toBeGreaterThanOrEqual(4.5);
  await first.evaluate((el) => el.setAttribute("data-variant", "default"));

  await page.keyboard.press("Escape");
  await expect(page.locator(`[role="menu"]`)).toHaveCount(0);
}

test.describe("dropdown menu contrast @stack", () => {
  test("project actions, account and File menus pass in every state", async ({ page }) => {
    const email = await signUp(page);
    await newProject(page, "Menus");

    await page.getByRole("button", { name: "File menu" }).click();
    await checkStates(page, "File menu");

    await toDashboard(page, email);
    await page.getByRole("tabpanel").getByRole("button", { name: "Actions for Menus" }).click();
    await checkStates(page, "project actions");

    await page.getByRole("button", { name: `Account: ${email}` }).click();
    await checkStates(page, "account menu");
  });
});
