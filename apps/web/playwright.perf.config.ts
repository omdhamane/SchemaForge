import { defineConfig, devices } from "@playwright/test";

// Performance suite (T100, SC-003 – SC-005, Constitution V.8). Runs the production build in
// Chromium, one test at a time, and writes test-results/perf.json. Targets are defined for the
// reference developer laptop; in CI the perf job is report-only (see .github/workflows/ci.yml).
const PORT = 4173;

export default defineConfig({
  testDir: "./tests/perf",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  reporter: "list",
  // Keep Playwright's per-run cleanup away from perf.json in test-results/.
  outputDir: "./test-results/perf-artifacts",
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1600, height: 900 },
    trace: "retain-on-failure",
    actionTimeout: 15_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1600, height: 900 } },
    },
  ],
  webServer: {
    command: "pnpm build && pnpm preview",
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
