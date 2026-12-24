/**
 * T052 (feature 006; FR-040 – FR-042, SC-006; WCAG 2.2): the criteria axe doesn't check.
 *
 * - 2.5.7 Dragging Movements: a table moves with single clicks (Move dialog).
 * - 2.5.8 Target Size (Minimum): every visible interactive element is at least 24 × 24 px, or is
 *   listed below as an exception with its reason.
 * - 2.4.11 Focus Not Obscured (Minimum): a focused table at each canvas edge is panned clear of the
 *   zoom controls, the minimap and the attribution.
 * - 3.2.6 Consistent Help: help is at the same place in the editor and on the sign-in page.
 */
import { expect, test, type Page } from "@playwright/test";
import { installFsAccessFake } from "./support/fsAccessFake";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });

/**
 * Exceptions to 2.5.8, each with its reason (matched against a description of the element).
 * - Inline links in a sentence are excepted by the criterion ("inline").
 * - Checkboxes are 16 px, but their label is part of the target: the label and box together are at
 *   least 24 px tall ("equivalent": clicking the label toggles it).
 */
const EXCEPTIONS: Array<{ match: RegExp; reason: string }> = [
  { match: /^input\[checkbox\]/, reason: "the label is part of the target (label + box ≥ 24 px)" },
];

/** Interactive elements smaller than 24 × 24 px, described as "tag[type] name (w×h)". */
async function undersized(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const selector =
      'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="combobox"]';
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (rect.width === 0 || rect.height === 0 || style.visibility === "hidden") continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      // Inline links inside running text are excepted by 2.5.8.
      if (el.tagName === "A" && style.display === "inline" && el.closest("p, li")) continue;
      if (rect.width >= 23.5 && rect.height >= 23.5) continue;
      const type = el instanceof HTMLInputElement ? `[${el.type}]` : "";
      const name = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? "";
      out.push(
        `${el.tagName.toLowerCase()}${type} ${name} (${Math.round(rect.width)}×${Math.round(rect.height)})`,
      );
    }
    return out;
  });
}

const unexcepted = (found: string[]) =>
  found.filter((item) => !EXCEPTIONS.some((e) => e.match.test(item)));

async function addTables(page: Page, count: number) {
  for (let i = 0; i < count; i++) {
    await tools(page).getByRole("button", { name: "Add Table" }).click();
  }
  await expect(canvas(page).locator("[data-table-id]")).toHaveCount(count);
}

async function placeSelected(page: Page, x: number, y: number) {
  for (const [label, value] of [
    ["X position", x],
    ["Y position", y],
  ] as const) {
    const field = properties(page).getByRole("spinbutton", { name: label });
    await field.fill(String(value));
    await field.press("Enter");
  }
}

test.beforeEach(async ({ page }) => {
  await installFsAccessFake(page);
  await page.goto("/");
});

test("2.5.7 — a table moves with single clicks, no drag", async ({ page }) => {
  await addTables(page, 1);
  const wrapper = node(page, "table_1").locator("xpath=..");
  const before = await wrapper.getAttribute("style");
  await node(page, "table_1").getByRole("button", { name: "Actions for table table_1" }).click();
  await page.getByRole("menuitem", { name: "Move…" }).click();
  const dialog = page.getByRole("dialog", { name: "Move table_1" });
  await dialog.getByRole("button", { name: "Move right" }).click();
  await dialog.getByRole("button", { name: "Move down" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(wrapper).not.toHaveAttribute("style", before ?? "");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(wrapper).toHaveAttribute("style", before ?? "");
});

test("2.5.8 — every target is at least 24 × 24 px or an exception", async ({ page }) => {
  await addTables(page, 2);
  await properties(page).getByRole("button", { name: "Add column" }).click();
  expect(unexcepted(await undersized(page)), "editor").toEqual([]);

  // Feature 007 (FR-060): the Import SQL dialog.
  await page.getByRole("banner").getByRole("button", { name: "File menu" }).click();
  await page.getByRole("menuitem", { name: "Import SQL…" }).click();
  await expect(page.getByRole("dialog", { name: "Import SQL" })).toBeVisible();
  expect(unexcepted(await undersized(page)), "import dialog").toEqual([]);
  await page.keyboard.press("Escape");

  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  expect(unexcepted(await undersized(page)), "sign-in").toEqual([]);
});

test("2.4.11 — a focused table at each canvas edge isn't covered by the overlays", async ({
  page,
}) => {
  const corners: Array<[string, number, number]> = [
    ["table_1", 0, 0],
    ["table_2", 0, 2400],
    ["table_3", 3200, 0],
    ["table_4", 3200, 2400],
  ];
  // Each new table is selected: place it right away (off-screen tables aren't rendered).
  for (const [name, x, y] of corners) {
    await tools(page).getByRole("button", { name: "Add Table" }).click();
    await expect(properties(page).getByRole("textbox", { name: "Table name" })).toHaveValue(name);
    await placeSelected(page, x, y);
  }
  const overlays = canvas(page).locator(
    ".react-flow__panel.bottom, .react-flow__minimap, .react-flow__attribution",
  );
  for (const [index, [name]] of corners.entries()) {
    // Reach the table with the keyboard (Home, then → in name order), as a keyboard user would.
    await canvas(page).locator("[data-table-id]").first().focus();
    await page.keyboard.press("Home");
    await expect(node(page, corners[0]![0])).toBeFocused();
    // One step at a time: each → pans to the next table, which is rendered only once on screen.
    for (let i = 1; i <= index; i++) {
      await page.keyboard.press("ArrowRight");
      await expect(node(page, corners[i]![0])).toBeFocused();
    }
    await page.waitForTimeout(100);
    const table = (await node(page, name).boundingBox())!;
    const area = (await canvas(page).boundingBox())!;
    expect(table.x, `${name} left`).toBeGreaterThanOrEqual(area.x - 1);
    expect(table.y, `${name} top`).toBeGreaterThanOrEqual(area.y - 1);
    expect(table.x + table.width, `${name} right`).toBeLessThanOrEqual(area.x + area.width + 1);
    expect(table.y + table.height, `${name} bottom`).toBeLessThanOrEqual(area.y + area.height + 1);
    for (const box of await overlays.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      }),
    )) {
      const intersects =
        table.x < box.x + box.width &&
        box.x < table.x + table.width &&
        table.y < box.y + box.height &&
        box.y < table.y + table.height;
      expect(intersects, `${name} under an overlay`).toBe(false);
    }
  }
});

test("2.4.11 — a table on screen but under the zoom controls is panned clear when focused", async ({
  page,
}) => {
  await tools(page).getByRole("button", { name: "Add Table" }).click();
  // Place the table, in screen terms, just inside the canvas's bottom-left corner: fully on screen,
  // but where the zoom controls are.
  const area = (await canvas(page).boundingBox())!;
  const { tx, ty, scale } = await canvas(page)
    .locator(".react-flow__viewport")
    .evaluate((el) => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      return { tx: m.e, ty: m.f, scale: m.a };
    });
  const toModel = (sx: number, sy: number) => ({
    x: Math.round((sx - tx) / scale),
    y: Math.round((sy - ty) / scale),
  });
  const target = toModel(16, area.height - 72);
  await placeSelected(page, target.x, target.y);
  const controls = (await canvas(page).locator(".react-flow__panel.bottom.left").boundingBox())!;
  const before = (await node(page, "table_1").boundingBox())!;
  expect(before.y + before.height).toBeGreaterThan(controls.y); // covered before focusing

  await canvas(page).locator("[data-table-id]").first().focus();
  await page.keyboard.press("Home");
  await expect(node(page, "table_1")).toBeFocused();
  await page.waitForTimeout(100);
  const after = (await node(page, "table_1").boundingBox())!;
  const intersects =
    after.x < controls.x + controls.width &&
    controls.x < after.x + after.width &&
    after.y < controls.y + controls.height &&
    controls.y < after.y + after.height;
  expect(intersects).toBe(false);
});

test("3.2.6 — help is at the same place in the editor and on the sign-in page", async ({
  page,
}) => {
  const editorHelp = await page
    .getByRole("banner")
    .getByRole("button", { name: "Keyboard shortcuts" })
    .boundingBox();
  await page.goto("/sign-in");
  const signInHelp = await page
    .getByRole("banner")
    .getByRole("button", { name: "Help" })
    .boundingBox();
  expect(Math.round(signInHelp!.y)).toBe(Math.round(editorHelp!.y));
  // First on the right: nothing but the account links after it.
  const right = page.getByRole("banner").getByRole("button", { name: "Help" }).locator("xpath=..");
  await expect(right.locator(":scope > *").first()).toHaveAccessibleName("Help");
});
