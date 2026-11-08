#!/usr/bin/env node
/**
 * Checks the web container's access log format (feature 002, T033; FR-015, Constitution VII.2;
 * specs/002-local-compose-stack/contracts/http-surface.md#access-log-stdout).
 *
 * Usage (after traffic has reached the container):
 *   node infra/compose/check-access-log.mjs                    # the Compose stack's `web` service
 *   node infra/compose/check-access-log.mjs --container <name> # any container, e.g. a scratch build
 *
 * Fails (exit 1) if there are no access lines, or if any access line is not JSON, lacks a
 * non-empty `correlationId`, has a query string in `request.uri`, or contains request or response
 * headers. For the Compose stack (feature 003) there must also be `/api/*` lines (requests proxied
 * to the API gateway), which follow the same rules.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const flag = process.argv.indexOf("--container");
const container = flag === -1 ? null : process.argv[flag + 1];

const args = container
  ? ["logs", container]
  : ["compose", "logs", "--no-color", "--no-log-prefix", "web"];
// Caddy writes to stderr and stdout; docker logs returns both through these streams.
const raw = execFileSync("docker", args, {
  cwd: REPO_ROOT,
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
  maxBuffer: 64 * 1024 * 1024,
});

const problems = [];
let accessLines = 0;
let apiLines = 0;
for (const [index, line] of raw.split(/\r?\n/).entries()) {
  if (!line.includes("http.log.access")) continue;
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    problems.push(`line ${index + 1}: not JSON`);
    continue;
  }
  if (!String(entry.logger ?? "").startsWith("http.log.access")) continue;
  accessLines += 1;
  if (String(entry.request?.uri ?? "").startsWith("/api/")) apiLines += 1;
  const where = `line ${index + 1} (${entry.request?.method ?? "?"} ${entry.request?.uri ?? "?"})`;
  if (typeof entry.correlationId !== "string" || entry.correlationId === "") {
    problems.push(`${where}: no correlationId`);
  }
  if (String(entry.request?.uri ?? "").includes("?")) {
    problems.push(`${where}: query string in request.uri`);
  }
  if (entry.request?.headers !== undefined) problems.push(`${where}: request headers logged`);
  if (entry.resp_headers !== undefined) problems.push(`${where}: response headers logged`);
}

if (accessLines === 0) problems.push("no access log lines found");
if (!container && apiLines === 0) problems.push("no /api/* access log lines found (feature 003)");
for (const problem of problems.slice(0, 20)) console.log(`FAIL  ${problem}`);
if (problems.length > 20) console.log(`FAIL  … and ${problems.length - 20} more`);
if (problems.length === 0)
  console.log(
    `PASS  ${accessLines} access log lines (${apiLines} for /api/*) are well-formed JSON`,
  );
process.exit(problems.length === 0 ? 0 : 1);
