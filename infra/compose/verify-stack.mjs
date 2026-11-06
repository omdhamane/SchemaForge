#!/usr/bin/env node
/**
 * Checks the running local Compose stack (feature 002; specs/002-local-compose-stack/contracts/
 * compose-stack.md#verification). Prints one PASS/FAIL line per check and exits 1 on any failure.
 *
 * Usage (stack running): node infra/compose/verify-stack.mjs
 *
 * The first check runs before all others (T021a): on Windows, Docker Desktop can publish the
 * editor's port even when another program already listens on it, so the container looks healthy
 * while the browser reaches the other program. Then the runtime hardening and port binding of the
 * `web` container (T025). Later stories add the network and health-timing checks (T039, T043a).
 */
import { execFileSync } from "node:child_process";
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

/** Runs a docker CLI command in the repository root (the Compose project) and returns stdout. */
function docker(...args) {
  return execFileSync("docker", args, { cwd: REPO_ROOT, encoding: "utf8" }).trim();
}

/** The web container's runtime restrictions (FR-011 – FR-013) and loopback-only port (FR-004). */
function checkRuntime() {
  const id = docker("compose", "ps", "-q", "web");
  if (!id) {
    report(false, "web container is running", "docker compose ps shows no web container");
    return;
  }
  const [info] = JSON.parse(docker("inspect", id));
  const user = info.Config.User ?? "";
  report(
    user !== "" && !/^(0|root)(:|$)/.test(user),
    "runs as a non-root user (FR-011)",
    `user "${user || "(image default: root)"}"`,
  );
  report(info.HostConfig.ReadonlyRootfs === true, "root filesystem is read-only (FR-012)");
  const capDrop = info.HostConfig.CapDrop ?? [];
  report(
    capDrop.map((c) => c.toUpperCase()).includes("ALL"),
    "all Linux capabilities dropped (FR-013)",
    `CapDrop ${JSON.stringify(capDrop)}`,
  );
  const securityOpt = info.HostConfig.SecurityOpt ?? [];
  report(
    securityOpt.some((o) => /^no-new-privileges(:true)?$/.test(o)),
    "privilege escalation disabled (FR-013)",
    `SecurityOpt ${JSON.stringify(securityOpt)}`,
  );
  const mounts = info.Mounts ?? [];
  report(
    !mounts.some((m) => m.Type === "bind" || /docker\.sock/.test(m.Source ?? "")),
    "no host directories or Docker socket mounted (FR-013)",
    mounts.length ? JSON.stringify(mounts.map((m) => `${m.Type}:${m.Destination}`)) : "",
  );
  const bindings = info.NetworkSettings.Ports?.["8080/tcp"] ?? [];
  report(
    bindings.length > 0 && bindings.every((b) => b.HostIp === "127.0.0.1"),
    "published only on 127.0.0.1 (FR-004)",
    JSON.stringify(bindings.map((b) => `${b.HostIp}:${b.HostPort}`)),
  );
}

const port = webPort();
if (!(await checkPortIdentity(port))) {
  // The remaining checks would only measure the other program.
  process.exit(1);
}
checkRuntime();

process.exit(failures === 0 ? 0 : 1);
