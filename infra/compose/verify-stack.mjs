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
 *
 * Feature 003 (T073; specs/003-schema-engine/contracts/compose-stack.md#stack-checks): the API
 * gateway, schema engine and telemetry collector: their hardening and ports, the telemetry
 * network, the engine's isolation, the per-start service credential, the /api route through the
 * web container, the collector's health and the gateway's readiness following the engine.
 *
 * Feature 004 (T024; specs/004-identity-projects/contracts/compose-stack.md §3): the identity and
 * project services, their databases and migrators (verify-mvp2.mjs).
 *   node infra/compose/verify-stack.mjs --limits   only check that identity-service and the sandbox orchestrator run with their
 *                                                  default sign-in and sign-up limits (T007)
 */
import { execFileSync, spawnSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkDefaultLimits, checkMvp2 } from "./verify-mvp2.mjs";
import { checkSandboxLimits, checkSandboxStack } from "./verify-sandbox-stack.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** A port setting as Compose sees it: shell environment, then the repository's .env, then default. */
function portSetting(name, fallback) {
  if (process.env[name]) return process.env[name];
  const envFile = `${REPO_ROOT}.env`;
  if (existsSync(envFile)) {
    const pattern = new RegExp(`^\\s*${name}\\s*=\\s*"?(\\d+)"?\\s*$`, "m");
    const match = pattern.exec(readFileSync(envFile, "utf8"));
    if (match?.[1]) return match[1];
  }
  return fallback;
}
const webPort = () => portSetting("SF_WEB_PORT", "8080");
const gatewayPort = () => portSetting("SF_GATEWAY_PORT", "8081");

let failures = 0;
function report(ok, name, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

/** The expected container, not another program, answers on the published port. */
async function checkPortIdentity(port, service = "schemaforge-web", setting = "SF_WEB_PORT") {
  const name = `${service} answers on 127.0.0.1:${port}`;
  const fix = `Set ${setting} in .env (see infra/compose/README.md).`;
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
  if (body?.service !== service) {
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

/**
 * Runtime restrictions (FR-011 – FR-013; feature 003 FR-052, FR-055a) and published ports
 * (FR-004; feature 003 FR-051) of one service. `port` is the container port that must be
 * published on 127.0.0.1, or null when the service must publish nothing.
 */
function checkRuntime(service, port) {
  const id = docker("compose", "ps", "-q", service);
  if (!id) {
    report(false, `${service} container is running`, `docker compose ps shows no ${service}`);
    return;
  }
  const [info] = JSON.parse(docker("inspect", id));
  const label = (text) => (service === "web" ? text : `${service}: ${text}`);
  const user = info.Config.User ?? "";
  report(
    user !== "" && !/^(0|root)(:|$)/.test(user),
    label("runs as a non-root user (FR-011)"),
    `user "${user || "(image default: root)"}"`,
  );
  report(info.HostConfig.ReadonlyRootfs === true, label("root filesystem is read-only (FR-012)"));
  const capDrop = info.HostConfig.CapDrop ?? [];
  report(
    capDrop.map((c) => c.toUpperCase()).includes("ALL"),
    label("all Linux capabilities dropped (FR-013)"),
    `CapDrop ${JSON.stringify(capDrop)}`,
  );
  const securityOpt = info.HostConfig.SecurityOpt ?? [];
  report(
    securityOpt.some((o) => /^no-new-privileges(:true)?$/.test(o)),
    label("privilege escalation disabled (FR-013)"),
    `SecurityOpt ${JSON.stringify(securityOpt)}`,
  );
  const mounts = info.Mounts ?? [];
  report(
    !mounts.some((m) => m.Type === "bind" || /docker\.sock/.test(m.Source ?? "")),
    label("no host directories or Docker socket mounted (FR-013)"),
    mounts.length ? JSON.stringify(mounts.map((m) => `${m.Type}:${m.Destination}`)) : "",
  );
  const published = Object.entries(info.NetworkSettings.Ports ?? {}).flatMap(([key, value]) =>
    (value ?? []).map((b) => `${key}->${b.HostIp}:${b.HostPort}`),
  );
  if (port === null) {
    report(published.length === 0, label("publishes no port"), JSON.stringify(published));
  } else {
    const bindings = info.NetworkSettings.Ports?.[`${port}/tcp`] ?? [];
    report(
      bindings.length > 0 &&
        bindings.every((b) => b.HostIp === "127.0.0.1") &&
        published.length === bindings.length,
      label("published only on 127.0.0.1 (FR-004)"),
      JSON.stringify(published),
    );
  }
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
  telemetry: `${PROJECT}_telemetry`,
};
/** Exact network membership per service (feature 003, contracts/compose-stack.md#networks). */
const MEMBERSHIP = {
  web: ["edge", "telemetry"],
  "api-gateway": ["edge", "internal"],
  "schema-engine": ["internal"],
  "otel-collector": ["internal", "telemetry"],
};
const IDENTITY_VOLUME = `${PROJECT}_service-identity`;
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
  for (const role of ["internal", "sandbox", "telemetry"]) {
    if (present[role]) {
      report(
        present[role].Internal === true,
        `${NETWORKS[role]} has no outside access (internal: true)`,
      );
    }
  }

  for (const [service, roles] of Object.entries(MEMBERSHIP)) {
    const id = docker("compose", "ps", "-q", service);
    if (!id) {
      report(false, `${service} joins exactly ${roles.join(" + ")}`, "not running");
      continue;
    }
    const [info] = JSON.parse(docker("inspect", id));
    const joined = Object.keys(info.NetworkSettings.Networks ?? {}).sort();
    const expected = roles.map((r) => NETWORKS[r]).sort();
    report(
      JSON.stringify(joined) === JSON.stringify(expected),
      `${service} joins exactly ${roles.join(" + ")}`,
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
  for (const role of ["internal", "sandbox", "telemetry"]) {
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

/**
 * One HTTP request from a throwaway, locked-down container; returns the status code, or null if
 * nothing answered. busybox wget prints the response headers with -S (not with -q) and exits non-zero on 4xx,
 * so the status is read from its output rather than its exit code.
 */
function httpStatus(network, url, { postData, headers = [] } = {}) {
  const args = ["run", "--rm", "--network", network, "--read-only", "--cap-drop", "ALL"];
  args.push("--entrypoint", "wget", IMAGE, "-S", "-T", "5", "-O", "/dev/null");
  for (const header of headers) args.push("--header", header);
  if (postData !== undefined) args.push("--post-data", postData);
  args.push(url);
  // Headers go to stderr, success or not.
  const result = spawnSync("docker", args, { cwd: REPO_ROOT, encoding: "utf8", timeout: 30_000 });
  const match = /HTTP\/1\.\d (\d{3})/.exec(`${result.stdout ?? ""}${result.stderr ?? ""}`);
  return match ? Number(match[1]) : null;
}

const MINIMAL_MODEL = readFileSync(
  `${REPO_ROOT}packages/contracts/fixtures/canonical-schema/v1/valid/minimal.json`,
  "utf8",
);
const JSON_HEADER = "Content-Type: application/json";

/** The current service credential, read the way the gateway reads it (uid 10001, read-only). */
function currentToken() {
  return docker(
    "run",
    "--rm",
    "--user",
    "10001:10001",
    "--read-only",
    "--cap-drop",
    "ALL",
    "-v",
    `${IDENTITY_VOLUME}:/run/sf-identity:ro`,
    "--entrypoint",
    "cat",
    IMAGE,
    // One token per caller since feature 005 (ADR-0014): the gateway's.
    "/run/sf-identity/gateway/token",
  );
}

/**
 * One HTTP request from the host on a new TCP connection (`agent: false`), returning
 * { status, json, error }.
 *
 * Never a pooled keep-alive connection: global fetch would reuse the socket opened by the
 * port-identity check a minute earlier, while this script restarts the engine and starts and
 * removes probe containers. Measured on Docker Desktop (Windows): that reused socket was sometimes
 * closed underneath the request ("other side closed"), the gateway never saw the request, and
 * the check reported the gateway as failing.
 */
function requestFromHost(url, { method = "GET", body, headers = {} } = {}) {
  return new Promise((resolve) => {
    const request = http.request(
      url,
      {
        method,
        agent: false,
        timeout: 10_000,
        headers: body === undefined ? headers : { "Content-Type": "application/json", ...headers },
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (text += chunk));
        response.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Not JSON: the caller only checks the status.
          }
          resolve({ status: response.statusCode ?? null, json, error: "" });
        });
      },
    );
    request.on("timeout", () => request.destroy(new Error("no answer within 10 s")));
    // Report why nothing came back (a swallowed error once hid the cause of a failure).
    request.on("error", (error) =>
      resolve({ status: null, json: null, error: `${error.code ?? error.name}: ${error.message}` }),
    );
    if (body !== undefined) request.write(body);
    request.end();
  });
}

const postFromHost = (url, body, headers = {}) =>
  requestFromHost(url, { method: "POST", body, headers });

async function waitUntil(predicate, limitMs) {
  const start = Date.now();
  while (Date.now() - start <= limitMs) {
    if (await predicate()) return Date.now() - start;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  return null;
}

/**
 * Feature 003: the engine is reachable only from internal and only with this start's credential
 * (SC-007, FR-044); the editor reaches the API through the web container (FR-006); the collector
 * is healthy; the gateway's readiness follows the engine (FR-053).
 */
async function checkServices() {
  const engine = "http://schema-engine:8000";
  report(
    httpStatus(NETWORKS.internal, `${engine}/health/live`) === 200,
    "a container on internal reaches schema-engine:8000 (positive control)",
  );
  for (const role of ["edge", "telemetry"]) {
    report(
      httpStatus(NETWORKS[role], `${engine}/health/live`) === null,
      `a container on ${role} cannot reach schema-engine`,
    );
  }

  const url = `${engine}/api/v1/validate`;
  const call = (token) =>
    httpStatus(NETWORKS.internal, url, {
      postData: MINIMAL_MODEL,
      headers: token ? [JSON_HEADER, `Authorization: Bearer ${token}`] : [JSON_HEADER],
    });
  report(call(null) === 401, "the engine refuses a call without the service credential (401)");
  report(call("x".repeat(43)) === 401, "the engine refuses a wrong service credential (401)");

  let oldToken = "";
  try {
    oldToken = currentToken();
  } catch (error) {
    report(false, "the service credential can be read by uid 10001", String(error.message));
  }
  if (oldToken) {
    report(call(oldToken) === 200, "the engine accepts the current credential (positive control)");
    docker("compose", "restart", "schema-engine");
    docker("compose", "up", "-d", "--wait", "schema-engine");
    const newToken = currentToken();
    report(newToken !== oldToken, "a restarted engine writes a new credential");
    report(call(oldToken) === 401, "the credential from the previous start is refused (401)");
    const viaGateway = await postFromHost(
      `http://127.0.0.1:${gatewayPort()}/api/v1/generate-sql`,
      MINIMAL_MODEL,
    );
    report(
      viaGateway.status === 200 && typeof viaGateway.json?.sql === "string",
      "the gateway still succeeds after the engine restarted (re-reads the credential)",
      `status ${viaGateway.status}${viaGateway.error ? `, ${viaGateway.error}` : ""}`,
    );
  }

  const viaWeb = await postFromHost(
    `http://127.0.0.1:${webPort()}/api/v1/generate-sql?q=QUERY-SECRET`,
    MINIMAL_MODEL,
    { "X-Request-ID": "verify-stack-1" },
  );
  report(
    viaWeb.status === 200 && Boolean(viaWeb.json?.sql?.includes("CREATE TABLE customer")),
    "the editor's origin reaches the API: web /api -> gateway -> engine (FR-006)",
    `status ${viaWeb.status}`,
  );

  report(
    httpStatus(NETWORKS.internal, "http://otel-collector:13133/") === 200,
    "the telemetry collector reports healthy (health_check extension)",
  );

  const ready = async () =>
    (await requestFromHost(`http://127.0.0.1:${gatewayPort()}/health/ready`)).status;
  docker("compose", "stop", "schema-engine");
  try {
    const notReadyMs = await waitUntil(async () => (await ready()) === 503, 15_000);
    report(notReadyMs !== null, "the gateway reports not ready while the engine is stopped");
  } finally {
    docker("compose", "start", "schema-engine");
  }
  const backMs = await waitUntil(async () => (await ready()) === 200, 30_000);
  report(
    backMs !== null,
    "the gateway is ready again within 30 s of the engine restarting",
    backMs === null ? "still not ready" : `${(backMs / 1000).toFixed(1)} s`,
  );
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

if (process.argv.includes("--limits")) {
  checkDefaultLimits(REPO_ROOT, report);
  checkSandboxLimits(REPO_ROOT, report);
  process.exit(failures === 0 ? 0 : 1);
}

const port = webPort();
if (!(await checkPortIdentity(port))) {
  // The remaining checks would only measure the other program.
  process.exit(1);
}
if (!(await checkPortIdentity(gatewayPort(), "schemaforge-api-gateway", "SF_GATEWAY_PORT"))) {
  process.exit(1);
}
checkRuntime("web", "8080");
checkRuntime("api-gateway", "8081");
checkRuntime("schema-engine", null);
checkRuntime("otel-collector", null);
await checkNetworks();
await checkServices();
await checkMvp2(REPO_ROOT, report);
await checkSandboxStack(REPO_ROOT, report);
await checkHealthTiming();

process.exit(failures === 0 ? 0 : 1);
