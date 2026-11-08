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
 * `web` container (T025), the networks and their isolation (T039), and health timing and recovery
 * (T043a; it restarts and briefly freezes `web`, then leaves it healthy).
 */
import { execFileSync } from "node:child_process";
import { lookup } from "node:dns/promises";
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
  return execFileSync("docker", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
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

/** Runs docker and reports only whether it exited 0 (for probes that are expected to fail). */
function dockerSucceeds(...args) {
  try {
    execFileSync("docker", args, { cwd: REPO_ROOT, stdio: "ignore", timeout: 30_000 });
    return true;
  } catch {
    return false;
  }
}

const PROJECT = "schemaforge";
const NETWORKS = {
  edge: `${PROJECT}_edge`,
  internal: `${PROJECT}_internal`,
  sandbox: `${PROJECT}_sandbox`,
};
const IMAGE = "schemaforge/web:local";
/**
 * Outside host for the egress checks. Probed by IP (resolved on the host) with a Host header, so a
 * missing DNS server on internal or sandbox cannot pass for isolation. Some networks block common
 * targets (1.1.1.1 is blocked on the primary machine's network); override with
 * SF_PROBE_OUTSIDE_HOST.
 */
const OUTSIDE_HOST = process.env.SF_PROBE_OUTSIDE_HOST ?? "example.com";

/** HTTP GET from a throwaway, locked-down container on `network`; true if it got a response. */
function probe(network, url, ...wgetArgs) {
  return dockerSucceeds(
    "run",
    "--rm",
    "--network",
    network,
    "--read-only",
    "--cap-drop",
    "ALL",
    "--entrypoint",
    "wget",
    IMAGE,
    "-q",
    "-T",
    "5",
    "-O",
    "/dev/null",
    ...wgetArgs,
    url,
  );
}

/** Network layout and isolation (FR-018, SC-007; contracts/compose-stack.md#networks). */
async function checkNetworks() {
  const present = {};
  for (const [role, name] of Object.entries(NETWORKS)) {
    try {
      const [info] = JSON.parse(docker("network", "inspect", name));
      present[role] = info;
      report(true, `network ${name} exists`);
    } catch {
      report(false, `network ${name} exists`, "not found (is it defined in compose.yaml?)");
    }
  }
  for (const role of ["internal", "sandbox"]) {
    if (present[role]) {
      report(
        present[role].Internal === true,
        `${NETWORKS[role]} has no outside access (internal: true)`,
      );
    }
  }

  const id = docker("compose", "ps", "-q", "web");
  if (id) {
    const [info] = JSON.parse(docker("inspect", id));
    const joined = Object.keys(info.NetworkSettings.Networks ?? {}).sort();
    report(
      joined.length === 1 && joined[0] === NETWORKS.edge,
      "web joins the edge network only",
      JSON.stringify(joined),
    );
  }

  if (present.edge) {
    report(
      probe(NETWORKS.edge, "http://web:8080/health/live"),
      "a container on edge reaches web:8080",
    );
  }

  // Positive control: without outside access from edge, "cannot reach outside" proves nothing.
  let outsideIp = null;
  try {
    outsideIp = (await lookup(OUTSIDE_HOST, { family: 4 })).address;
  } catch {
    // Reported below as inconclusive.
  }
  const outside = outsideIp ? [`http://${outsideIp}/`, "--header", `Host: ${OUTSIDE_HOST}`] : null;
  const outsideReachable =
    present.edge && outside ? probe(NETWORKS.edge, outside[0], ...outside.slice(1)) : false;
  for (const role of ["internal", "sandbox"]) {
    if (!present[role]) continue;
    const name = `a container on ${role} cannot reach the outside world (${OUTSIDE_HOST} at ${outsideIp ?? "?"})`;
    if (!outsideReachable) {
      report(
        false,
        name,
        `inconclusive: ${OUTSIDE_HOST} is not reachable even from edge (set SF_PROBE_OUTSIDE_HOST)`,
      );
    } else {
      report(!probe(NETWORKS[role], outside[0], ...outside.slice(1)), name);
    }
  }

  if (present.internal && present.sandbox) {
    const listener = `sf-probe-internal-${process.pid}`;
    try {
      docker(
        "run",
        "-d",
        "--rm",
        "--name",
        listener,
        "--network",
        NETWORKS.internal,
        "--read-only",
        "--cap-drop",
        "ALL",
        "--tmpfs",
        "/tmp",
        "-e",
        "XDG_DATA_HOME=/tmp/d",
        "-e",
        "XDG_CONFIG_HOME=/tmp/c",
        IMAGE,
        "caddy",
        "respond",
        "--listen",
        ":9000",
        "--body",
        "ok",
      );
      const ip = docker(
        "inspect",
        "-f",
        `{{(index .NetworkSettings.Networks "${NETWORKS.internal}").IPAddress}}`,
        listener,
      );
      // Positive control: the listener answers inside internal (retry while Caddy starts).
      let reachableInside = false;
      for (let attempt = 0; attempt < 5 && !reachableInside; attempt++) {
        reachableInside = probe(NETWORKS.internal, `http://${ip}:9000/`);
      }
      const name = "a container on sandbox cannot reach a service on internal";
      if (!reachableInside) {
        report(
          false,
          name,
          `inconclusive: the probe service at ${ip}:9000 did not answer inside internal`,
        );
      } else {
        report(!probe(NETWORKS.sandbox, `http://${ip}:9000/`), name, `target ${ip}:9000`);
      }
    } finally {
      dockerSucceeds("rm", "-f", listener);
    }
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Container state of `web`: status, health and restart count. */
function webState() {
  const id = docker("compose", "ps", "-a", "-q", "web");
  if (!id) return { id: "", status: "missing", health: "", restarts: 0 };
  const [info] = JSON.parse(docker("inspect", id));
  return {
    id,
    status: info.State.Status,
    health: info.State.Health?.Status ?? "",
    restarts: info.RestartCount ?? 0,
  };
}

/** Polls every second until `done(state)` or `limitMs`; returns elapsed ms, or null on timeout. */
async function waitFor(done, limitMs) {
  const start = Date.now();
  while (Date.now() - start <= limitMs) {
    if (done(webState())) return Date.now() - start;
    await sleep(1_000);
  }
  return null;
}

/**
 * Health timing and recovery (T043a; SC-006, FR-017). Measured on the primary machine:
 * - `docker compose kill` is treated by Docker as a deliberate stop, so the restart policy does
 *   not apply; a crash is simulated by the server process exiting inside the container.
 * - `docker compose pause` marks the container unhealthy at once without running the health
 *   check; a hang is simulated with SIGSTOP from the host, so the health check really fails.
 * Leaves `web` running and healthy.
 */
async function checkHealthTiming() {
  const LIMIT = 30_000;
  const healthy = (s) => s.status === "running" && s.health === "healthy";

  docker("compose", "stop", "web");
  const started = Date.now();
  docker("compose", "up", "-d", "--wait", "web");
  const startupMs = Date.now() - started;
  report(
    startupMs <= LIMIT,
    "web is healthy within 30 s of starting (SC-006)",
    `${(startupMs / 1000).toFixed(1)} s`,
  );

  const before = webState().restarts;
  dockerSucceeds("compose", "exec", "-T", "web", "kill", "-TERM", "1");
  const recoveredMs = await waitFor((s) => s.restarts > before && healthy(s), LIMIT);
  report(
    recoveredMs !== null,
    "web restarts and is healthy again within 30 s after its server process exits (FR-017)",
    recoveredMs === null ? "did not recover" : `${(recoveredMs / 1000).toFixed(1)} s`,
  );

  const { id } = webState();
  try {
    docker("kill", "-s", "SIGSTOP", id);
    const unhealthyMs = await waitFor((s) => s.health === "unhealthy", LIMIT);
    report(
      unhealthyMs !== null,
      "a hung server is reported unhealthy within 30 s (SC-006)",
      unhealthyMs === null ? "still not unhealthy" : `${(unhealthyMs / 1000).toFixed(1)} s`,
    );
  } finally {
    dockerSucceeds("kill", "-s", "SIGCONT", id);
  }
  const backMs = await waitFor(healthy, LIMIT);
  report(
    backMs !== null,
    "web is healthy again after the hang ends",
    backMs === null ? "still unhealthy" : `${(backMs / 1000).toFixed(1)} s`,
  );
}

const port = webPort();
if (!(await checkPortIdentity(port))) {
  // The remaining checks would only measure the other program.
  process.exit(1);
}
checkRuntime();
await checkNetworks();
await checkHealthTiming();

process.exit(failures === 0 ? 0 : 1);
