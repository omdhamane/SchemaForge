/**
 * Stops and starts the schema engine for US3 (feature 003, T067, T083): through the native
 * launcher's control endpoint (playwright.services.config.ts) or through Compose
 * (playwright.container.config.ts sets SF_E2E_TARGET=container).
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect } from "@playwright/test";

const REPO_ROOT = join(import.meta.dirname, "../../../../..");
const CONTROL = `http://127.0.0.1:${process.env.SF_ENGINE_CONTROL_PORT ?? 8289}`;
const inContainer = () => process.env.SF_E2E_TARGET === "container";

function compose(...args: string[]): void {
  execFileSync("docker", ["compose", ...args], { cwd: REPO_ROOT, stdio: "ignore" });
}

export async function stopEngine(): Promise<void> {
  if (inContainer()) compose("stop", "schema-engine");
  else expect((await fetch(`${CONTROL}/stop`, { method: "POST" })).status).toBe(200);
}

export async function startEngine(): Promise<void> {
  // `up --wait` returns once the engine reports healthy again.
  if (inContainer()) compose("up", "-d", "--wait", "schema-engine");
  else expect((await fetch(`${CONTROL}/start`, { method: "POST" })).status).toBe(200);
}
