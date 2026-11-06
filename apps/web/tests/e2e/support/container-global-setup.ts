/**
 * Global setup for the container e2e run (feature 002, T021a). Before any test runs, check that
 * the SchemaForge web container, and not another program, answers on the configured port.
 *
 * Why: on Windows, Docker Desktop can publish 127.0.0.1:<port> even when another program already
 * listens on that port (found with an EnterpriseDB web service on 8080). The container then
 * reports healthy, because its health check runs inside the container, while the browser reaches
 * the other program and every test times out.
 */
import type { FullConfig } from "@playwright/test";

const TIMEOUT_MS = 5_000;

export default async function containerGlobalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL;
  if (!baseURL) throw new Error("playwright.container.config.ts has no baseURL");
  const url = new URL("/health/live", baseURL);
  const port = url.port || "80";
  const fix = "Set SF_WEB_PORT in .env (see infra/compose/README.md).";

  let body: unknown;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    body = await response.json().catch(() => null);
  } catch {
    throw new Error(
      `Nothing answered on port ${port} on 127.0.0.1 within ${TIMEOUT_MS / 1000} s. Start the ` +
        `stack with "docker compose up --build -d --wait" (using the same SF_WEB_PORT). ${fix}`,
    );
  }
  const service = (body as { service?: unknown } | null)?.service;
  if (service !== "schemaforge-web") {
    throw new Error(
      `Port ${port} on 127.0.0.1 is answered by another program, not SchemaForge. ${fix}`,
    );
  }
}
