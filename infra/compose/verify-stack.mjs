#!/usr/bin/env node
/**
 * Checks the running local Compose stack (feature 002; specs/002-local-compose-stack/contracts/
 * compose-stack.md#verification). Prints one PASS/FAIL line per check and exits 1 on any failure.
 *
 * Usage (stack running): node infra/compose/verify-stack.mjs
 *
 * The first check runs before all others (T021a): on Windows, Docker Desktop can publish the
 * editor's port even when another program already listens on it, so the container looks healthy
 * while the browser reaches the other program. Later stories add the runtime hardening and
 * network checks (T025, T039, T043a).
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** SF_WEB_PORT as Compose sees it: shell environment, then the repository's .env, then 8080. */
function webPort() {
  if (process.env.SF_WEB_PORT) return process.env.SF_WEB_PORT;
  const envFile = `${REPO_ROOT}.env`;
  if (existsSync(envFile)) {
    const match = /^\s*SF_WEB_PORT\s*=\s*"?(\d+)"?\s*$/m.exec(readFileSync(envFile, "utf8"));
    if (match?.[1]) return match[1];
  }
  return "8080";
}

let failures = 0;
function report(ok, name, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

/** The editor's web container, not another program, answers on the published port. */
async function checkPortIdentity(port) {
  const name = `SchemaForge answers on 127.0.0.1:${port}`;
  const fix = "Set SF_WEB_PORT in .env (see infra/compose/README.md).";
  let body;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health/live`, {
      signal: AbortSignal.timeout(5_000),
    });
    body = await response.json().catch(() => null);
  } catch {
    report(false, name, `nothing answered within 5 s; start the stack first. ${fix}`);
    return false;
  }
  if (body?.service !== "schemaforge-web") {
    report(
      false,
      name,
      `Port ${port} on 127.0.0.1 is answered by another program, not SchemaForge. ${fix}`,
    );
    return false;
  }
  report(true, name);
  return true;
}

const port = webPort();
if (!(await checkPortIdentity(port))) {
  // The remaining checks would only measure the other program.
  process.exit(1);
}

process.exit(failures === 0 ? 0 : 1);
