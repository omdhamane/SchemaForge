/**
 * Feature 015 (US3; FR-006, SC-004): the "Search schemas" combobox: up to 8 matches under the
 * field, arrow keys, Enter opens, Esc closes, "No schemas match", "Show all n" focuses the grid;
 * axe with the list open. Projects API stubbed: no stack.
 */
import { expect, test } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { schema, stubSignedIn } from "./support/stubbedProjects";

test.beforeEach(async ({ page }) => {
  await stubSignedIn(page, [
    ...Array.from({ length: 11 }, (_, i) => schema(i, `Orders ${i}`)),
    schema(20, "Inventory"),
  ]);
  await page.goto("/");
  await expect(page.getByRole("list", { name: "Schemas", exact: true })).toBeVisible();
});

test("arrow keys and Enter open a match", async ({ page }) => {
  const input = page.getByRole("combobox", { name: "Search schemas" });
  await input.fill("invent");
  const listbox = page.getByRole("listbox", { name: "Matching schemas" });
  await expect(listbox.getByRole("option")).toHaveText([/Inventory/]);
  await expectNoA11yViolations(page);
  await page.keyboard.press("ArrowDown");
  await expect(listbox.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/projects/${schema(20, "x").id}$`));
});

test("at most 8 options, Show all hands focus to the filtered grid", async ({ page }) => {
  const input = page.getByRole("combobox", { name: "Search schemas" });
  await input.fill("orders");
  const options = page.getByRole("listbox").getByRole("option");
  await expect(options).toHaveCount(9);
  await expect(options.last()).toHaveText("Show all 11 schemas");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toBeHidden();
  await expect(page.getByRole("tabpanel")).toBeFocused();
  await expect(
    page.getByRole("list", { name: "Schemas", exact: true }).getByRole("link"),
  ).toHaveCount(11);
});

test("Esc closes, no results says so", async ({ page }) => {
  const input = page.getByRole("combobox", { name: "Search schemas" });
  await input.fill("zzz");
  await expect(page.getByRole("listbox").getByRole("option")).toHaveText("No schemas match");
  await page.keyboard.press("Escape");
  await expect(input).toHaveAttribute("aria-expanded", "false");
  await expect(input).toHaveValue("zzz");
  await expect(input).toBeFocused();
});

test("with no results, the list does not cover the grid's Clear search button", async ({
  page,
}) => {
  const input = page.getByRole("combobox", { name: "Search schemas" });
  await input.fill("zzz");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(input).toHaveValue("");
  await expect(page.getByRole("listbox")).toBeHidden();
});
