import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// The existing e2e and accessibility suites against the containerized editor (feature 002,
// FR-021, research R10). Start the stack first: `docker compose up --build -d --wait`.
// No webServer: the Compose stack serves the production build on 127.0.0.1.
/**
 * SF_WEB_PORT as Compose sees it: the shell environment first, then the repository's .env file
 * (Compose reads it automatically), then the default 8080. Without this, a port set only in .env
 * would make the tests target the wrong port.
 */
function webPort(): string {
  if (process.env.SF_WEB_PORT) return process.env.SF_WEB_PORT;
  const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
  if (existsSync(envFile)) {
    const match = /^\s*SF_WEB_PORT\s*=\s*"?(\d+)"?\s*$/m.exec(readFileSync(envFile, "utf8"));
    if (match?.[1]) return match[1];
  }
  return "8080";
}

const port = webPort();

export default defineConfig({
  ...base,
  webServer: undefined,
  // Abort early if another program, not the web container, answers on the port (T021a).
  globalSetup: "./tests/e2e/support/container-global-setup.ts",
  outputDir: "./test-results/container",
  reporter: process.env.CI
    ? [["html", { open: "never", outputFolder: "playwright-report-container" }], ["list"]]
    : "list",
  use: {
    ...base.use,
    baseURL: process.env.SF_BASE_URL ?? `http://127.0.0.1:${port}`,
  },
  // Chromium only: Firefox keeps running against the preview server in the e2e job (spec
  // Assumptions). Tests that only apply to the container check for this project name.
  projects: [{ name: "container", use: { ...devices["Desktop Chrome"] } }],
});
