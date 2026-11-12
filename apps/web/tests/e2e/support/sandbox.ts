/**
 * Feature 005 e2e helpers: importing a fixture as a project, the sandbox panel, and stopping the
 * worker through Compose (playwright.container.config.ts) so a run stays queued.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { stageFile } from "./fsAccessFake";

const REPO_ROOT = join(import.meta.dirname, "../../../../..");
const FIXTURES = join(REPO_ROOT, "packages/contracts/fixtures/canonical-schema/v1");

export const fixture = (group: string, name: string) =>
  readFileSync(join(FIXTURES, group, `${name}.json`), "utf8");

export const panel = (page: Page) => page.getByRole("dialog", { name: "Sandbox" });
export const runButton = (page: Page) =>
  page.getByRole("banner").getByRole("button", { name: "Run in sandbox" });

/** Imports a fixture as a new project through the dashboard and waits for the editor. */
export async function importProject(page: Page, group: string, name: string): Promise<void> {
  await stageFile(page, `${name}.schemaforge.json`, fixture(group, name));
  await page.getByRole("button", { name: /Import file/ }).click();
  await page
    .getByRole("dialog", { name: "Import file" })
    .getByRole("button", { name: "Import" })
    .click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
}

/** File menu > "Sandbox runs…". */
export async function openRunHistory(page: Page): Promise<void> {
  await page.getByRole("button", { name: "File menu" }).click();
  await page.getByRole("menuitem", { name: "Sandbox runs…" }).click();
  await expect(panel(page).getByRole("tab", { name: "History" })).toBeVisible();
}

export const inContainer = () => process.env.SF_E2E_TARGET === "container";

function compose(...args: string[]): void {
  execFileSync("docker", ["compose", ...args], { cwd: REPO_ROOT, stdio: "ignore" });
}

/** Stops the sandbox worker: runs stay queued until it is back. */
export function stopWorker(): void {
  compose("stop", "sandbox-worker");
}

/** Starts the worker again and waits until it is healthy. */
export function startWorker(): void {
  compose("up", "-d", "--wait", "--no-deps", "sandbox-worker");
}
