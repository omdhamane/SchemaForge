import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// The existing e2e and accessibility suites against the containerized editor (feature 002,
// FR-021, research R10). Start the stack first: `docker compose up --build -d --wait`.
// No webServer: the Compose stack serves the production build on 127.0.0.1.
const port = process.env.SF_WEB_PORT ?? "8080";

export default defineConfig({
  ...base,
  webServer: undefined,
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
