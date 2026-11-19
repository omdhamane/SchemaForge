#!/usr/bin/env node
/**
 * Captures the review screenshots of checklists/visual-review.md (T002 "before", T056 "after")
 * against a running stack, at 1440 × 900 and 1024 × 768.
 *
 *   node specs/006-ui-ux-polish/checklists/screenshots/capture.mjs <before|after> [base URL]
 *
 * Signs up a fresh account, imports two fixture projects through the API, and saves JPEGs to
 * checklists/screenshots/<before|after>/. Needs the stack with the raised sign-up limit (as in
 * tools\verify.cmd full).
 */
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../../../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const phase = process.argv[2] === "after" ? "after" : "before";
const BASE = process.argv[3] ?? `http://localhost:${process.env.SF_WEB_PORT ?? "8090"}`;
const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const OUT = fileURLToPath(new URL(`./${phase}/`, import.meta.url));
const fixture = (name) =>
  readFileSync(`${ROOT}packages/contracts/fixtures/canonical-schema/v1/valid/${name}.json`, "utf8");
const SIZES = [
  [1440, 900],
  [1024, 768],
];

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();

async function shoot(name) {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}${name}-${width}.jpg`, type: "jpeg", quality: 70 });
  }
  console.log(`captured ${name}`);
}

const call = (method, path, body, raw) =>
  page.evaluate(
    async ([method, path, body, raw, token]) => {
      const response = await fetch(path, {
        method,
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: raw ?? (body ? JSON.stringify(body) : undefined),
      });
      return { status: response.status, json: await response.json().catch(() => null) };
    },
    [method, path, body, raw, globalThis.token],
  );

await page.goto(`${BASE}/sign-in`);
await page.getByRole("heading", { level: 1, name: "Sign in" }).waitFor();
await shoot("sign-in");
await page.goto(`${BASE}/sign-up`);
await page.getByRole("heading", { level: 1 }).waitFor();
await shoot("sign-up");

const email = `review-${crypto.randomUUID()}@example.com`;
const signedUp = await call("POST", "/api/v1/auth/sign-up", { email, password: "review passphrase long" });
globalThis.token = signedUp.json?.accessToken;
await page.goto(`${BASE}/`);
await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
await page.waitForTimeout(800);
await shoot("dashboard-empty");

await call("POST", `/api/v1/projects?name=${encodeURIComponent("E-Commerce Schema")}&kind=import`, null, fixture("composite-fk"));
await call("POST", `/api/v1/projects?name=Inventory&kind=import`, null, fixture("junction-table"));
await call("POST", `/api/v1/projects?name=${encodeURIComponent("HR Directory")}&kind=import`, null, fixture("minimal"));
await page.reload();
await page.getByRole("link", { name: "E-Commerce Schema" }).waitFor();
await shoot("dashboard-projects");

await page.goto(`${BASE}/editor`);
await page.getByRole("main", { name: "Schema canvas" }).waitFor();
await shoot("editor-empty");

await page.goto(`${BASE}/`);
await page.getByRole("link", { name: "E-Commerce Schema" }).click();
await page.locator("[data-table-id]").first().waitFor();
await page.waitForTimeout(800);
await shoot("editor-tables");
await page.locator("[data-table-id]").first().click();
await shoot("editor-selected");

await page.getByRole("button", { name: "Run in sandbox" }).click();
await page
  .getByRole("dialog", { name: "Sandbox" })
  .getByRole("status")
  .filter({ hasText: /Succeeded|Failed|Timed out/ })
  .waitFor({ timeout: 60_000 })
  .catch(() => undefined);
await shoot("sandbox");

await browser.close();
