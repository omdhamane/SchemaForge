/**
 * T087 — US-5 "Navigate and arrange the canvas", scenarios 1–5 (FR-060–FR-063, FR-087, SC-005).
 * Saves go to an in-page fake of the File System Access API so file contents can be compared.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { chooseType } from "./support/editing";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const header = (page: Page) => page.getByRole("banner");
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });
const nodes = (page: Page) => canvas(page).locator("[data-table-id]");
const viewport = (page: Page) => canvas(page).locator(".react-flow__viewport");
const press = (page: Page, keys: string) =>
  page.keyboard.press(keys.replace("Mod", process.platform === "darwin" ? "Meta" : "Control"));

async function createTable(
  page: Page,
  name: string,
  columns: Array<[string, string]> = [],
  pk?: string,
) {
  await tools(page).getByRole("button", { name: "Table" }).click();
  const tableName = properties(page).getByRole("textbox", { name: "Table name" });
  await tableName.fill(name);
  await tableName.press("Enter");
  for (const [column, type] of columns) {
    await properties(page).getByRole("button", { name: "Add column" }).click();
    const field = properties(page)
      .getByRole("group", { name: /^Column column_\d+$/ })
      .last()
      .getByRole("textbox", { name: "Name" });
    await field.fill(column);
    await field.press("Enter");
    await chooseType(
      properties(page)
        .getByRole("group", { name: `Column ${column}` })
        .getByRole("combobox", { name: "Type" }),
      type,
    );
  }
  if (pk)
    await properties(page)
      .getByRole("combobox", { name: "Add column to primary key" })
      .selectOption(pk);
}

/** Fit the view first: earlier steps (e.g. creating a table off to the right) may have panned. */
async function fitView(page: Page) {
  await canvas(page).getByRole("button", { name: "Fit view" }).click();
}

async function setPosition(page: Page, table: string, x: number, y: number) {
  await fitView(page);
  await node(page, table).click();
  for (const [label, value] of [
    ["X position", x],
    ["Y position", y],
  ] as const) {
    const field = properties(page).getByRole("spinbutton", { name: label });
    await field.fill(String(value));
    await field.press("Enter");
  }
}

const transform = (page: Page) =>
  viewport(page).evaluate((el) => (el as HTMLElement).style.transform);
async function boxes(page: Page) {
  return nodes(page).evaluateAll((els) =>
    els
      .map((e) => e.getBoundingClientRect())
      .map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })),
  );
}
const overlapping = (rects: Array<{ x: number; y: number; w: number; h: number }>) =>
  rects.some((a, i) =>
    rects.some(
      (b, j) => i < j && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h,
    ),
  );

async function centerOf(locator: Locator) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown> & {
      __sf: { files: Record<string, string>; saveAs: string | null };
    };
    w.__sf = { files: {}, saveAs: null };
    const handle = (name: string) => ({
      kind: "file",
      name,
      async getFile() {
        return new File([w.__sf.files[name] ?? ""], name);
      },
      async createWritable() {
        let buffer = "";
        return {
          async write(chunk: string) {
            buffer += chunk;
          },
          async close() {
            w.__sf.files[name] = buffer;
          },
        };
      },
    });
    w.showSaveFilePicker = async (o: { suggestedName: string }) =>
      handle(w.__sf.saveAs ?? o.suggestedName);
    w.showOpenFilePicker = async () => {
      throw new DOMException("aborted", "AbortError");
    };
  });
  await page.goto("/");
});

const savedFile = (page: Page, name = "untitled.schemaforge.json") =>
  page.evaluate(
    (n) =>
      (window as unknown as { __sf: { files: Record<string, string> } }).__sf.files[n] as string,
    name,
  );

test("1 — panning and zooming move the view smoothly and the grid follows the zoom", async ({
  page,
}) => {
  await createTable(page, "customer", [["id", "bigint"]], "id");
  const before = await transform(page);

  const pane = canvas(page).locator(".react-flow__pane");
  const box = (await pane.boundingBox())!;
  // Start in empty space near the top centre, away from the zoom controls and the minimap.
  await page.mouse.move(box.x + box.width / 2, box.y + 30);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 200, box.y + 130, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => transform(page)).not.toBe(before);

  await node(page, "customer").focus();
  const panned = await transform(page);
  await page.keyboard.press("+");
  await expect.poll(() => transform(page)).not.toBe(panned);
  expect(await transform(page)).toMatch(/scale\(1\.[1-9]/);
  await expect(canvas(page).locator(".react-flow__background pattern")).toHaveAttribute(
    "width",
    /^(1[7-9]|[2-9]\d)/,
  );
  await expectNoA11yViolations(page);
});

test("2 — dragging a table moves it, its edges follow, and the position snaps to the grid", async ({
  page,
}) => {
  await createTable(page, "customer", [["id", "bigint"]], "id");
  await createTable(
    page,
    "orders",
    [
      ["id", "bigint"],
      ["customer_id", "bigint"],
    ],
    "id",
  );
  await node(page, "orders").press("r");
  const dialog = page.getByRole("dialog", { name: "Create relationship" });
  await dialog.getByRole("combobox", { name: "Parent table" }).selectOption({ label: "customer" });
  await dialog.getByRole("button", { name: "Create relationship" }).click();
  const edgePath = canvas(page).locator(".react-flow__edge-path").first();
  const pathBefore = await edgePath.getAttribute("d");

  // Drag by the title bar (the node's first <div> is a connection handle, which starts a link).
  const start = await centerOf(node(page, "orders").getByText("orders", { exact: true }));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 150, start.y + 210, { steps: 10 });
  await page.mouse.up();

  await expect.poll(() => edgePath.getAttribute("d")).not.toBe(pathBefore);
  await node(page, "orders").click();
  const x = Number(
    await properties(page).getByRole("spinbutton", { name: "X position" }).inputValue(),
  );
  const y = Number(
    await properties(page).getByRole("spinbutton", { name: "Y position" }).inputValue(),
  );
  expect([x % 16, y % 16]).toEqual([0, 0]);
  expect(y).toBeGreaterThan(64);
  await expect(header(page)).toContainText(/unsaved changes/i);
  await expectNoA11yViolations(page);
});

test("3 — auto-layout rearranges a cluttered diagram without overlaps", async ({ page }) => {
  for (const name of ["a", "b", "c", "d", "e"])
    await createTable(page, name, [["id", "bigint"]], "id");
  for (const name of ["a", "b", "c", "d", "e"]) await setPosition(page, name, 96, 64); // all stacked
  expect(overlapping(await boxes(page))).toBe(true);

  await tools(page).getByRole("button", { name: "Auto Layout" }).click();
  await expect.poll(async () => overlapping(await boxes(page))).toBe(false);
  await expect(nodes(page)).toHaveCount(5);
  await expectNoA11yViolations(page);
});

test("4 — moving or auto-laying out tables changes only the layout section of the file", async ({
  page,
}) => {
  await createTable(page, "customer", [["id", "bigint"]], "id");
  await createTable(page, "orders", [["id", "bigint"]], "id");
  await press(page, "Mod+S");
  const first = JSON.parse(await savedFile(page)) as {
    schema: unknown;
    layout: { tables: Record<string, unknown> };
  };

  await setPosition(page, "orders", 512, 320);
  await press(page, "Mod+S");
  const second = JSON.parse(await savedFile(page)) as typeof first;
  expect(second.schema).toEqual(first.schema);
  expect(second.layout.tables).not.toEqual(first.layout.tables);

  await fitView(page);
  await node(page, "orders").focus();
  await page.keyboard.press("Shift+L");
  await expect
    .poll(async () => (await header(page).textContent()) ?? "")
    .toMatch(/unsaved changes/i);
  await press(page, "Mod+S");
  const third = JSON.parse(await savedFile(page)) as typeof first;
  expect(third.schema).toEqual(first.schema);
});

test("5 — fit to view shows every table; panning and zooming are saved but never make the model unsaved", async ({
  page,
}) => {
  await createTable(page, "near", [["id", "bigint"]], "id");
  await createTable(page, "far", [["id", "bigint"]], "id");
  await setPosition(page, "far", 4000, 2400);
  await press(page, "Mod+S");
  await expect(header(page)).not.toContainText(/unsaved changes/i);

  await canvas(page).getByRole("button", { name: "Fit view" }).click();
  await expect(node(page, "near")).toBeInViewport();
  await expect(node(page, "far")).toBeInViewport();
  await expect(header(page)).not.toContainText(/unsaved changes/i);

  await node(page, "near").focus();
  await page.keyboard.press("0");
  await expect.poll(() => transform(page)).toMatch(/scale\(1\)/);
  await press(page, "Mod+ArrowLeft");
  await expect(header(page)).not.toContainText(/unsaved changes/i);
  await press(page, "Mod+S");
  const saved = JSON.parse(await savedFile(page)) as {
    layout: { viewport: { x: number; y: number; zoomPercent: number } };
  };
  expect(saved.layout.viewport.zoomPercent).toBe(100);
  expect(Number.isInteger(saved.layout.viewport.x)).toBe(true);
  expect(saved.layout.viewport.x).not.toBe(0);
  await expectNoA11yViolations(page);
});
