/**
 * Feature 015 (FR-008): finds elements whose content spills out of their box. An element
 * overflows when its content is wider than it and it neither clips nor scrolls (overflow-x
 * `visible`), or when it sticks out of the window without a horizontal scroll container around it.
 * Truncated text (`overflow: hidden` + ellipsis) and scroll regions are fine by design. The
 * editor canvas (React Flow) pans by design and is left out.
 */
import { expect, type Page } from "@playwright/test";

export async function overflowingElements(page: Page, root = "body"): Promise<string[]> {
  return page.evaluate((selector) => {
    const found: string[] = [];
    const scope = document.querySelector(selector);
    if (!scope) return found;
    const width = document.documentElement.clientWidth;
    const describe = (el: Element) => {
      const cls = typeof el.className === "string" ? el.className.slice(0, 80) : "";
      const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      return `<${el.tagName.toLowerCase()} class="${cls}"> "${text}"`;
    };
    const scrollsX = (el: Element) => {
      const x = getComputedStyle(el).overflowX;
      return x === "auto" || x === "scroll" || x === "hidden" || x === "clip";
    };
    const inScroller = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (scrollsX(p)) return true;
      }
      return false;
    };
    for (const el of scope.querySelectorAll<HTMLElement>("*")) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.closest(".react-flow, .sr-only, [hidden]")) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.display === "contents" || style.visibility === "hidden")
        continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (
        style.display !== "inline" &&
        style.overflowX === "visible" &&
        el.clientWidth > 0 &&
        el.scrollWidth > el.clientWidth + 1
      ) {
        found.push(`content wider than its box: ${describe(el)}`);
      } else if ((rect.right > width + 1 || rect.left < -1) && !inScroller(el)) {
        found.push(`outside the window: ${describe(el)}`);
      }
    }
    return found;
  }, root);
}

export async function expectNoOverflow(page: Page, root = "body"): Promise<void> {
  expect(await overflowingElements(page, root), "elements overflowing their container").toEqual([]);
}
