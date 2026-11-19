import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// SQL export journeys (feature 003, T055) against natively started services: the schema engine
// (from its uv virtual environment, via tests/e2e/support/engineLauncher.mjs), the API gateway
// (Node) and the production build via `vite preview`, whose /api proxy forwards to the gateway
// (same origin, CSP unchanged). Runs only tests tagged @services;
// from US5 the same tests also run against the Compose stack (e2e:container).
// Needs: uv, Python 3.13 (uv installs it), pnpm.
const ENGINE_PORT = 8288;
const ENGINE_CONTROL_PORT = 8289; // engineLauncher.mjs: lets US3 stop and restart the engine
const GATEWAY_PORT = 8281;
const PREVIEW_PORT = 4174;
// The engine writes a fresh service credential per caller at its start (ADR-0014):
// <dir>/gateway/token, <dir>/orchestrator/token. The gateway reads its own.
const IDENTITY_FILE = join(mkdtempSync(join(tmpdir(), "sf-e2e-identity-")), "token");
const GATEWAY_TOKEN_FILE = join(dirname(IDENTITY_FILE), "gateway", "token");

const env = (extra: Record<string, string>): Record<string, string> => ({
  ...(process.env as Record<string, string>),
  ...extra,
});

export default defineConfig({
  ...base,
  grep: /@services/,
  // Feature 004 journeys need the whole stack (T032a).
  grepInvert: /@stack/,
  outputDir: "./test-results/services",
  reporter: process.env.CI
    ? [["html", { open: "never", outputFolder: "playwright-report-services" }], ["list"]]
    : "list",
  use: { ...base.use, baseURL: `http://localhost:${PREVIEW_PORT}` },
  // US3 stops and restarts the shared engine; other tests must not run while it is down.
  fullyParallel: false,
  workers: 1,
  projects: [{ name: "services", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node tests/e2e/support/engineLauncher.mjs",
      url: `http://127.0.0.1:${ENGINE_PORT}/health/ready`,
      env: env({
        SF_IDENTITY_FILE: IDENTITY_FILE,
        SF_ENGINE_PORT: String(ENGINE_PORT),
        SF_ENGINE_CONTROL_PORT: String(ENGINE_CONTROL_PORT),
      }),
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      command: "pnpm --filter api-gateway build && pnpm --filter api-gateway start",
      url: `http://127.0.0.1:${GATEWAY_PORT}/health/ready`,
      env: env({
        PORT: String(GATEWAY_PORT),
        SF_ENGINE_URL: `http://127.0.0.1:${ENGINE_PORT}`,
        SF_IDENTITY_FILE: GATEWAY_TOKEN_FILE,
        SF_RATE_LIMIT_PER_MINUTE: "600",
      }),
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      command: `pnpm build && pnpm exec vite preview --port ${PREVIEW_PORT} --strictPort`,
      url: `http://localhost:${PREVIEW_PORT}`,
      env: env({ SF_GATEWAY_PORT: String(GATEWAY_PORT) }),
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
