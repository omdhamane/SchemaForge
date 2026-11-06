/**
 * T072 — US-3 "Save and reopen a model without data loss", scenarios 1–6, the unsaved-change guard,
 * view-only changes (FR-087), and the download/upload fallback (FR-080–FR-087, SC-002).
 *
 * Native save/open dialogs cannot be driven by Playwright, so the File System Access tests install
 * an in-page fake of showSaveFilePicker/showOpenFilePicker that keeps files in memory. The fallback
 * tests remove those APIs and use real downloads and file choosers.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";

const tools = (page: Page) => page.getByRole("complementary", { name: "Modeling Tools" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const header = (page: Page) => page.getByRole("banner");
const canvas = (page: Page) => page.getByRole("main", { name: "Schema canvas" });
const nodes = (page: Page) => canvas(page).locator("[data-table-id]");
const node = (page: Page, name: string) =>
  canvas(page).getByRole("group", { name: new RegExp(`^Table ${name},`) });

async function createTable(
  page: Page,
  name: string,
  columns: Array<[string, string]>,
  pk: string[] = [],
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
    await properties(page)
      .getByRole("group", { name: `Column ${column}` })
      .getByRole("combobox", { name: "Type" })
      .selectOption(type);
  }
  for (const column of pk) {
    await properties(page)
      .getByRole("combobox", { name: "Add column to primary key" })
      .selectOption(column);
  }
}

/** order_line(order_id, line_no) with a composite PK; shipment references it with ON DELETE CASCADE. */
async function buildModel(page: Page) {
  await createTable(
    page,
    "order_line",
    [
      ["order_id", "bigint"],
      ["line_no", "integer"],
    ],
    ["order_id", "line_no"],
  );
  await createTable(
    page,
    "shipment",
    [
      ["id", "bigint"],
      ["order_line_order_id", "bigint"],
      ["order_line_line_no", "integer"],
    ],
    ["id"],
  );
  await node(page, "shipment").click();
  await node(page, "shipment").press("r");
  const dialog = page.getByRole("dialog", { name: "Create relationship" });
  await dialog
    .getByRole("combobox", { name: "Parent table" })
    .selectOption({ label: "order_line" });
  await dialog.getByRole("combobox", { name: "On delete" }).selectOption("CASCADE");
  await dialog.getByRole("button", { name: "Create relationship" }).click();
  await expect(canvas(page).locator("[data-relationship]")).toHaveCount(1);
}

const press = (page: Page, keys: string) =>
  page.keyboard.press(keys.replace("Mod", process.platform === "darwin" ? "Meta" : "Control"));

test.describe("with the File System Access API", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown> & {
        __sf: { files: Record<string, string>; saveAs: string | null; open: string | null };
      };
      w.__sf = { files: {}, saveAs: null, open: null };
      const handle = (name: string) => ({
        kind: "file",
        name,
        async getFile() {
          return new File([w.__sf.files[name] ?? ""], name, { type: "application/json" });
        },
        async createWritable() {
          let buffer = "";
          return {
            async write(chunk: string | Blob) {
              buffer += typeof chunk === "string" ? chunk : await chunk.text();
            },
            async close() {
              w.__sf.files[name] = buffer;
            },
          };
        },
      });
      w.showSaveFilePicker = async (options: { suggestedName: string }) =>
        handle(w.__sf.saveAs ?? options.suggestedName);
      w.showOpenFilePicker = async () => {
        if (!w.__sf.open) throw new DOMException("The user aborted a request.", "AbortError");
        return [handle(w.__sf.open)];
      };
    });
    await page.goto("/");
  });

  const files = (page: Page) =>
    page.evaluate(
      () => (window as unknown as { __sf: { files: Record<string, string> } }).__sf.files,
    );
  const stage = (page: Page, name: string, text: string) =>
    page.evaluate(
      ([n, t]) => {
        const sf = (
          window as unknown as { __sf: { files: Record<string, string>; open: string | null } }
        ).__sf;
        sf.files[n as string] = t as string;
        sf.open = n as string;
      },
      [name, text],
    );

  test("1 — Save writes the schema and, separately, the layout", async ({ page }) => {
    await buildModel(page);
    await press(page, "Mod+S");
    await expect(header(page)).toContainText("untitled.schemaforge.json");
    const saved = (await files(page))["untitled.schemaforge.json"] as string;
    const json = JSON.parse(saved) as {
      schema: { tables: unknown[]; foreignKeys: unknown[] };
      layout: { tables: Record<string, unknown> };
    };
    expect(Object.keys(json)).toEqual(["dialect", "formatVersion", "layout", "schema"]);
    expect(json.schema.tables).toHaveLength(2);
    expect(json.schema.foreignKeys).toHaveLength(1);
    expect(Object.keys(json.layout.tables)).toHaveLength(2);
    await expectNoA11yViolations(page);
  });

  test("2 + 3 — reopening restores everything, and saving again is byte-identical", async ({
    page,
  }) => {
    await buildModel(page);
    await press(page, "Mod+S");
    const first = (await files(page))["untitled.schemaforge.json"] as string;
    const labels = await nodes(page).evaluateAll((els) =>
      els.map((e) => [
        e.getAttribute("aria-label"),
        e.closest(".react-flow__node")?.getAttribute("style"),
      ]),
    );

    await page.reload();
    await expect(nodes(page)).toHaveCount(0);
    await stage(page, "shop.schemaforge.json", first);
    await header(page).getByRole("button", { name: "Open" }).click();

    await expect(nodes(page)).toHaveCount(2);
    expect(
      await nodes(page).evaluateAll((els) =>
        els.map((e) => [
          e.getAttribute("aria-label"),
          e.closest(".react-flow__node")?.getAttribute("style"),
        ]),
      ),
    ).toEqual(labels);
    await node(page, "shipment").click();
    await expect(
      properties(page)
        .getByRole("group", { name: /^shipment\(/ })
        .getByRole("combobox", { name: "On delete" }),
    ).toHaveValue("CASCADE");

    await page.evaluate(() => {
      (window as unknown as { __sf: { saveAs: string } }).__sf.saveAs = "copy.schemaforge.json";
    });
    await press(page, "Mod+Shift+S");
    await expect(header(page)).toContainText("copy.schemaforge.json");
    expect((await files(page))["copy.schemaforge.json"]).toBe(first);
    await expectNoA11yViolations(page);
  });

  test("4 — malformed, foreign, and newer-version files are refused; the model is unchanged", async ({
    page,
  }) => {
    await createTable(page, "keep_me", [["id", "bigint"]], ["id"]);
    await press(page, "Mod+S");
    for (const [name, text, message] of [
      ["broken.json", "{ nope", /not valid JSON/i],
      ["other.json", '{"hello": "world"}', /not a SchemaForge model/i],
      [
        "future.json",
        '{"formatVersion": 2, "dialect": "postgresql"}',
        /unsupported format version 2/i,
      ],
    ] as const) {
      await stage(page, name, text);
      await press(page, "Mod+O");
      const alert = page.getByRole("alertdialog", { name: `Cannot open ${name}` });
      await expect(alert).toContainText(message);
      await expectNoA11yViolations(page);
      await alert.getByRole("button", { name: "OK" }).click();
      await expect(nodes(page)).toHaveCount(1);
      await expect(node(page, "keep_me")).toBeVisible();
    }
  });

  test("5 — unsaved changes are guarded on new and open, and the user can cancel", async ({
    page,
  }) => {
    await createTable(page, "draft", [["id", "bigint"]]);
    await expect(header(page)).toContainText(/unsaved changes/i);

    await header(page).getByRole("button", { name: "File menu" }).click();
    await page.getByRole("menuitem", { name: "New model" }).click();
    const guard = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
    await expect(guard).toBeVisible();
    await expectNoA11yViolations(page);
    await guard.getByRole("button", { name: "Cancel" }).click();
    await expect(node(page, "draft")).toBeVisible();

    await stage(
      page,
      "empty.schemaforge.json",
      '{"dialect":"postgresql","formatVersion":1,"layout":{"tables":{},"viewport":{"x":0,"y":0,"zoomPercent":100}},"schema":{"foreignKeys":[],"tables":[]}}\n',
    );
    await press(page, "Mod+O");
    await expect(guard).toBeVisible();
    await guard.getByRole("button", { name: "Discard changes" }).click();
    await expect(nodes(page)).toHaveCount(0);
    await expect(header(page)).toContainText("empty.schemaforge.json");
    await expect(header(page)).not.toContainText(/unsaved changes/i);
  });

  test("5b — closing the page with unsaved changes asks the browser to confirm", async ({
    page,
  }) => {
    await createTable(page, "draft", [["id", "bigint"]]);
    const dialog = page.waitForEvent("dialog");
    await page.close({ runBeforeUnload: true });
    const shown = await dialog;
    expect(shown.type()).toBe("beforeunload");
    await shown.dismiss();
  });

  test("6 — a model with validation errors still saves and reopens with its errors", async ({
    page,
  }) => {
    await createTable(page, "broken", [["id", "bigint"]]);
    const name = properties(page)
      .getByRole("group", { name: "Column id" })
      .getByRole("textbox", { name: "Name" });
    await name.fill("");
    await name.press("Enter");
    await expect(header(page).getByRole("status")).toContainText(/1 error/);
    await press(page, "Mod+S");
    const saved = (await files(page))["untitled.schemaforge.json"] as string;
    await page.reload();
    await stage(page, "broken.schemaforge.json", saved);
    await press(page, "Mod+O");
    await expect(nodes(page)).toHaveCount(1);
    await expect(header(page).getByRole("status")).toContainText(/1 error/);
  });

  test("FR-087 — after opening, panning and zooming never trigger the unsaved-changes guard", async ({
    page,
  }) => {
    await createTable(page, "a", [["id", "bigint"]], ["id"]);
    await press(page, "Mod+S");
    const saved = (await files(page))["untitled.schemaforge.json"] as string;
    await stage(page, "a.schemaforge.json", saved);
    await press(page, "Mod+O");
    await expect(nodes(page)).toHaveCount(1);

    const pane = canvas(page).locator(".react-flow__pane");
    const box = (await pane.boundingBox())!;
    await page.mouse.move(box.x + box.width - 40, box.y + box.height - 40);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 200, box.y + box.height - 160, { steps: 5 });
    await page.mouse.up();
    await page.mouse.wheel(0, -300);

    await press(page, "Mod+O");
    await expect(page.getByRole("alertdialog", { name: "Discard unsaved changes?" })).toHaveCount(
      0,
    );
    await expect(nodes(page)).toHaveCount(1);
  });
});

test.describe("without the File System Access API (download/upload fallback)", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
      delete (window as unknown as Record<string, unknown>).showOpenFilePicker;
    });
    await page.goto("/");
  });

  test("saves by download and reopens through a file chooser, byte-identical", async ({ page }) => {
    await buildModel(page);
    const downloadEvent = page.waitForEvent("download");
    await press(page, "Mod+S");
    const download = await downloadEvent;
    expect(download.suggestedFilename()).toBe("untitled.schemaforge.json");
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    const saved = Buffer.concat(chunks);

    await page.reload();
    const chooserEvent = page.waitForEvent("filechooser");
    await header(page).getByRole("button", { name: "Open" }).click();
    const chooser = await chooserEvent;
    await chooser.setFiles({
      name: "shop.schemaforge.json",
      mimeType: "application/json",
      buffer: saved,
    });
    await expect(nodes(page)).toHaveCount(2);
    await expect(header(page)).toContainText("shop.schemaforge.json");

    const again = page.waitForEvent("download");
    await press(page, "Mod+S");
    const second = await again;
    const chunks2: Buffer[] = [];
    for await (const chunk of await second.createReadStream()) chunks2.push(chunk as Buffer);
    expect(Buffer.concat(chunks2).equals(saved)).toBe(true);
    await expectNoA11yViolations(page);
  });
});
