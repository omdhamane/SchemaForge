/** Helpers for the SQL export journeys (feature 003). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { installFsAccessFake, stageFile } from "./fsAccessFake";

const CONTRACTS = join(import.meta.dirname, "../../../../../packages/contracts");
const FIXTURES = join(CONTRACTS, "fixtures/canonical-schema/v1");
const GOLDEN = join(CONTRACTS, "fixtures/sql/v1");

export const header = (page: Page) => page.getByRole("banner");
export const sqlDialog = (page: Page) => page.getByRole("dialog", { name: "Generate SQL" });
export const sqlText = (page: Page) =>
  sqlDialog(page).getByRole("textbox", { name: "Generated SQL" });

/** The committed golden script for a fixture, e.g. `golden("valid", "junction-table")`. */
export function golden(group: string, name: string): string {
  return readFileSync(join(GOLDEN, group, `${name}.sql`), "utf8");
}

/** Opens the editor with a shared fixture loaded through the File > Open path. */
export async function openFixture(page: Page, group: string, name: string): Promise<void> {
  await installFsAccessFake(page);
  await page.goto("/");
  const fileName = `${name}.schemaforge.json`;
  await stageFile(page, fileName, readFileSync(join(FIXTURES, group, `${name}.json`), "utf8"));
  await header(page).getByRole("button", { name: "Open" }).click();
  await expect(header(page).getByText(fileName)).toBeVisible();
}
