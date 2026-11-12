import { defineConfig, devices } from "@playwright/test";

// End-to-end and accessibility tests (research R9, R11; Constitution V.5).
// Runs against the production build via `vite preview`, so the production CSP is in effect.
const PORT = 4173;

export default defineConfig({
  testDir: "./tests/e2e",
  // Tests tagged @services need the schema engine and gateway (feature 003); they run under
  // playwright.services.config.ts (and, from US5, against the Compose stack). Tests tagged @stack
  // need the whole stack with the identity and project services (feature 004, T032a); they run
  // only under playwright.container.config.ts.
  grepInvert: /@services|@stack/,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  ],
  webServer: {
    command: "pnpm build && pnpm preview",
    url: `http://localhost:${PORT}`,
    // The preview's /api proxy (feature 003) points at a closed port, so a gateway that happens to
    // run on this machine (the Compose stack publishes 8081) can't answer here.
    env: { ...(process.env as Record<string, string>), SF_GATEWAY_PORT: "9" },
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
