/**
 * T039 (feature 006; US4 AS1 – AS6, SC-006, SC-007; @stack): a dashboard that finds projects
 * quickly: sort and search with eight projects, recents, the empty and loading states, and axe on
 * each state of Projects and Archived.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { newProject, signUp, toDashboard } from "./support/accounts";

const grid = (page: Page) => page.getByRole("list", { name: "Projects", exact: true });
const cardNames = (page: Page) => grid(page).getByRole("link");
const status = (page: Page) => page.locator('p[role="status"][aria-live="polite"]').first();

const NAMES = ["delta", "Alpha", "hotel", "charlie", "Echo", "bravo", "golf", "foxtrot"];

test.describe("US4 dashboard @stack", () => {
  test("empty state, then the loading skeleton (AS5)", async ({ page }) => {
    await signUp(page);
    await expect(page.getByRole("heading", { name: "No projects yet" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create your first project" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Import a file" })).toBeVisible();
    await expectNoA11yViolations(page);

    await page.getByRole("tab", { name: "Archived" }).click();
    await expect(page.getByRole("heading", { name: "Nothing archived" })).toBeVisible();
    await expectNoA11yViolations(page);

    // Slow the list down to see the skeleton and its status message.
    await page.route("**/api/v1/projects?**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await page.getByRole("tab", { name: "Projects" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Loading projects…" })).toBeAttached();
    await expect(page.locator('[data-slot="skeleton"]').first()).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test("sort and search with eight projects; recents come first (AS1 – AS4, AS6)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const email = await signUp(page);
    for (const name of NAMES) {
      await newProject(page, name);
      await toDashboard(page, email);
    }
    await expect(cardNames(page)).toHaveCount(8);

    // Last edited, newest first (the default).
    await expect(cardNames(page)).toHaveText([...NAMES].reverse());

    // Name, A to Z, ignoring case.
    await page.getByLabel("Sort by").selectOption("name");
    const sorted = [...NAMES].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" }),
    );
    await expect(cardNames(page)).toHaveText(sorted);
    await page.getByRole("button", { name: "A to Z" }).click();
    await expect(page.getByRole("button", { name: "Z to A" })).toBeVisible();
    await expect(cardNames(page)).toHaveText([...sorted].reverse());
    await expectNoA11yViolations(page);

    // The choice is kept.
    await page.reload();
    await expect(page.getByLabel("Sort by")).toHaveValue("name");

    // Search filters the cards and announces the count.
    await page.getByLabel("Search projects").fill("O");
    const matching = NAMES.filter((n) => n.toLowerCase().includes("o"));
    await expect(cardNames(page)).toHaveCount(matching.length);
    await expect(status(page)).toHaveText(`${matching.length} projects match`);
    await page.getByLabel("Search projects").fill("zzz");
    await expect(page.getByRole("heading", { name: 'No projects match "zzz"' })).toBeVisible();
    await expect(status(page)).toHaveText("No projects match");
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(cardNames(page)).toHaveCount(8);

    // Open two projects and come back: they lead "Recent", the latest first.
    for (const name of ["Alpha", "golf"]) {
      await grid(page).getByRole("link", { name, exact: true }).click();
      await expect(page.getByRole("banner").getByTitle(name, { exact: true })).toBeVisible();
      await toDashboard(page, email);
    }
    const recent = page.getByRole("list", { name: "Recent projects" }).getByRole("link");
    await expect(recent.nth(0)).toHaveText("golf");
    await expect(recent.nth(1)).toHaveText("Alpha");
    await expect(page.getByRole("link", { name: /^Continue golf/ })).toBeVisible();
    await expectNoA11yViolations(page);
  });
});
