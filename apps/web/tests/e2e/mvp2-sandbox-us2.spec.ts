/**
 * T054 — feature 005 US2 "Only SchemaForge-generated SQL from your own saved project is run"
 * against the whole stack (FR-001, FR-002, SC-004; @stack). The API-level checks of every sandbox
 * operation are in infra/compose/verify-isolation.mjs; here: what another user sees in the editor.
 */
import { expect, test } from "@playwright/test";
import { addTable, newProject, saveStatus, signUp } from "./support/accounts";

test.describe("US2 sandbox isolation @stack", () => {
  test("another user can't open the project, so can't run it; the run request carries no SQL", async ({
    browser,
  }) => {
    const ana = await browser.newContext();
    const anaPage = await ana.newPage();
    await signUp(anaPage);
    const url = await newProject(anaPage, "Private sandbox");
    await addTable(anaPage, "secret");
    await expect(saveStatus(anaPage)).toHaveText(/^Saved \d/, { timeout: 10_000 });

    // Ana's run request: only a revision (or nothing) goes to the server, never SQL (FR-001). The
    // generated client sends a Request object, whose body Playwright can't see; record it in the page.
    await anaPage.evaluate(() => {
      const bodies: string[] = [];
      (window as unknown as { sandboxBodies: string[] }).sandboxBodies = bodies;
      const original = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const request = input instanceof Request ? input.clone() : new Request(input, init);
        if (request.method === "POST" && request.url.endsWith("/sandbox-runs")) {
          void request
            .clone()
            .text()
            .then((text) => bodies.push(text));
        }
        return original(input, init);
      };
    });
    await anaPage.getByRole("banner").getByRole("button", { name: "Run in sandbox" }).click();
    await expect
      .poll(() =>
        anaPage.evaluate(() => (window as unknown as { sandboxBodies: string[] }).sandboxBodies),
      )
      .toHaveLength(1);
    const [text] = await anaPage.evaluate(
      () => (window as unknown as { sandboxBodies: string[] }).sandboxBodies,
    );
    const body = JSON.parse(text ?? "null") as Record<string, unknown>;
    expect(Object.keys(body).every((key) => key === "revision")).toBe(true);
    await expect(anaPage.getByRole("dialog", { name: "Sandbox" }).getByRole("status")).toHaveText(
      "Succeeded",
      {
        timeout: 30_000,
      },
    );

    const ben = await browser.newContext();
    const benPage = await ben.newPage();
    await signUp(benPage);
    await benPage.goto(url);
    await expect(benPage.getByRole("heading", { name: "Project not found" })).toBeVisible();
    await expect(benPage.getByRole("button", { name: "Run in sandbox" })).toHaveCount(0);
    await ana.close();
    await ben.close();
  });
});
