/**
 * Feature 005 stack checks (T018, T024; specs/005-sql-sandbox/contracts/compose-stack.md §3),
 * called by verify-stack.mjs:
 *   1 hardening, users, limits and networks of the new services and the secrets job;
 *   2 reachability, each "unreachable" with a positive control (FR-015, FR-041);
 *   3 per-caller service credentials (ADR-0014);
 *   4 broker identity: the worker can't queue jobs or forge the sender (ADR-0013);
 *   5 health and JSON logs of the orchestrator and the worker;
 *   6 secrets: file modes, nothing in a tracked file.
 * With --limits (after the test limits are cleared): the orchestrator's default limits.
 *
 * Nothing here prints a password or token: generated values are compared, never shown.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { checkHardening, readOnVolume, run, statOnVolume } from "./verify-mvp2.mjs";

const PROJECT = "schemaforge";
const WORKER_IMAGE = "schemaforge/sandbox-worker:local";

export const SANDBOX_SERVICES = {
  "sandbox-orchestrator": {
    user: "10001:10001",
    networks: ["internal", "sandbox-queue", "sandbox-state"],
  },
  "sandbox-worker": {
    user: "10001:10001",
    networks: ["sandbox", "sandbox-queue", "sandbox-telemetry"],
  },
  "sandbox-db": { user: "70:70", networks: ["sandbox"] },
  rabbitmq: { user: "100:101", networks: ["sandbox-queue"] },
  redis: { user: "999:1000", networks: ["sandbox-state"] },
  "sandbox-otel-collector": { user: "10001:10001", networks: ["sandbox-telemetry"] },
};

/** The memory, CPU and process limits of contracts/compose-stack.md §1. */
const LIMITS = {
  "sandbox-orchestrator": { memory: 512, pids: 128 },
  "sandbox-worker": { memory: 256, pids: 64 },
  "sandbox-db": { memory: 1024, pids: 64 },
  rabbitmq: { memory: 512, pids: 256 },
  redis: { memory: 384, pids: 64 },
};

function out(repoRoot, ...args) {
  return execFileSync("docker", args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function inspect(repoRoot, service, all = false) {
  const id = out(repoRoot, "compose", "ps", ...(all ? ["-a"] : []), "-q", service);
  return id ? JSON.parse(out(repoRoot, "inspect", id.split("\n")[0]))[0] : null;
}

/** TCP connect from a throwaway container on `network` (the worker image's --probe connect). */
export function reachableFrom(repoRoot, network, target) {
  const result = run(repoRoot, [
    "run",
    "--rm",
    "--network",
    `${PROJECT}_${network}`,
    "--read-only",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges:true",
    "--user",
    "10001:10001",
    WORKER_IMAGE,
    "--probe",
    "connect",
    target,
  ]);
  return result.status === 0;
}

/** TCP connect from inside the running worker container itself (N4). */
export function workerReaches(repoRoot, target) {
  return (
    run(repoRoot, [
      "compose",
      "exec",
      "-T",
      "sandbox-worker",
      "dotnet",
      "SandboxWorker.Host.dll",
      "--probe",
      "connect",
      target,
    ]).status === 0
  );
}

/** An HTTP status from inside the gateway container, with the given token file as the service credential. */
function statusFromGateway(repoRoot, url, { tokenFile, method = "GET", userToken = false } = {}) {
  const script = `
const fs = require("fs");
const headers = {};
if (${JSON.stringify(tokenFile ?? "")}) headers["x-sf-service-token"] = fs.readFileSync(${JSON.stringify(tokenFile ?? "")}, "utf8").trim();
if (${userToken}) headers.authorization = "Bearer not-a-real-token";
fetch(${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, headers }).then((r) => console.log(r.status), () => console.log(0));`;
  const result = run(repoRoot, ["compose", "exec", "-T", "api-gateway", "node", "-e", script]);
  return Number((result.stdout ?? "").trim());
}

/** An HTTP status from a throwaway container on internal, with a token read from a volume subpath inside it. */
function statusWithVolumeToken(
  repoRoot,
  url,
  volume,
  file,
  { header = "x-sf-service-token", method = "GET" } = {},
) {
  const script = `
const fs = require("fs");
const token = fs.readFileSync("/t/${file}", "utf8").trim();
const headers = ${JSON.stringify(header)} === "authorization" ? { authorization: "Bearer " + token } : { [${JSON.stringify(header)}]: token };
if (${JSON.stringify(method)} !== "GET") headers["content-type"] = "application/json";
fetch(${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, headers, body: ${JSON.stringify(method)} === "GET" ? undefined : "{}" }).then((r) => console.log(r.status), () => console.log(0));`;
  const result = run(repoRoot, [
    "run",
    "--rm",
    "--network",
    `${PROJECT}_internal`,
    "--read-only",
    "--cap-drop",
    "ALL",
    "--user",
    "10001:10001",
    "-v",
    `${PROJECT}_${volume}:/t:ro`,
    "--entrypoint",
    "node",
    "schemaforge/api-gateway:local",
    "-e",
    script,
  ]);
  return Number((result.stdout ?? "").trim());
}

export async function checkSandboxStack(repoRoot, report) {
  // Check 1: hardening, users, networks, limits; the secrets job; the anchor is gone.
  for (const [service, expected] of Object.entries(SANDBOX_SERVICES)) {
    const info = inspect(repoRoot, service);
    if (!info) {
      report(false, `${service} container is running`);
      continue;
    }
    checkHardening(repoRoot, report, service, expected, info);
    const limit = LIMITS[service];
    if (limit) {
      report(
        info.HostConfig.Memory === limit.memory * 1024 * 1024 &&
          info.HostConfig.PidsLimit === limit.pids,
        `${service}: limited to ${limit.memory} MiB and ${limit.pids} processes`,
        `${info.HostConfig.Memory / 1024 / 1024} MiB, pids ${info.HostConfig.PidsLimit}`,
      );
    }
  }
  const secrets = inspect(repoRoot, "sandbox-secrets", true);
  report(
    secrets?.State.Status === "exited" &&
      secrets.State.ExitCode === 0 &&
      secrets.HostConfig.NetworkMode === "none",
    "sandbox-secrets exited with 0, without any network",
    secrets
      ? `${secrets.State.Status}, exit ${secrets.State.ExitCode}, ${secrets.HostConfig.NetworkMode}`
      : "no container",
  );
  report(
    !out(repoRoot, "compose", "config", "--services").split(/\r?\n/).includes("sandbox-anchor"),
    "the sandbox network anchor is gone",
  );
  const db = inspect(repoRoot, "sandbox-db");
  report(
    (db?.Mounts ?? []).every((m) => m.Destination !== "/var/lib/postgresql/data") &&
      Object.keys(db?.HostConfig.Tmpfs ?? {}).includes("/var/lib/postgresql/data"),
    "sandbox-db keeps its data on tmpfs, never a volume (FR-017)",
  );

  // Check 2: reachability. Positive controls first, so "unreachable" means isolation.
  const controls = [
    ["sandbox", "sandbox-db:5432"],
    ["sandbox-queue", "rabbitmq:5672"],
    ["sandbox-state", "redis:6379"],
    ["internal", "sandbox-orchestrator:8080"],
  ];
  const controlsPass = controls.map(([network, target]) => {
    const ok = reachableFrom(repoRoot, network, target);
    report(ok, `${target} answers on ${network} (positive control)`);
    return ok;
  });
  if (controlsPass.every(Boolean)) {
    for (const [network, target] of [
      ["internal", "sandbox-db:5432"],
      ["internal", "rabbitmq:5672"],
      ["internal", "redis:6379"],
      ["sandbox", "redis:6379"],
      ["sandbox", "rabbitmq:5672"],
      ["sandbox", "api-gateway:8081"],
      ["sandbox", "project-service:8080"],
      ["sandbox-queue", "redis:6379"],
      ["sandbox-queue", "sandbox-db:5432"],
    ]) {
      report(!reachableFrom(repoRoot, network, target), `${target} is unreachable from ${network}`);
    }
  }
  const workerControls = ["sandbox-db:5432", "rabbitmq:5672", "sandbox-otel-collector:4318"].map(
    (target) => {
      const ok = workerReaches(repoRoot, target);
      report(ok, `the worker reaches ${target} (positive control)`);
      return ok;
    },
  );
  if (workerControls.every(Boolean)) {
    for (const target of [
      "sandbox-orchestrator:8080",
      "redis:6379",
      "otel-collector:4318",
      "api-gateway:8081",
      "project-db:5432",
      "169.254.169.254:80",
    ]) {
      report(!workerReaches(repoRoot, target), `the worker can't reach ${target} (FR-015, FR-041)`);
    }
  }

  // Check 3: per-caller credentials (ADR-0014).
  report(
    statusFromGateway(
      repoRoot,
      "http://sandbox-orchestrator:8080/api/v1/projects/x/sandbox-runs",
    ) === 401,
    "the orchestrator answers 401 without a service credential",
  );
  report(
    statusFromGateway(repoRoot, "http://sandbox-orchestrator:8080/api/v1/projects/x/sandbox-runs", {
      tokenFile: "/run/sf-sandbox-orchestrator/gateway/token",
    }) === 401,
    "the orchestrator answers 401 with the gateway's credential but no user token",
  );
  report(
    statusWithVolumeToken(
      repoRoot,
      "http://project-service:8080/api/v1/projects",
      "project-service-credential",
      "orchestrator/token",
      { method: "POST" },
    ) === 403,
    "project-service refuses the orchestrator's credential on a write (403 CALLER_NOT_ALLOWED)",
  );
  const engineOk = statusWithVolumeToken(
    repoRoot,
    "http://schema-engine:8000/api/v1/validate",
    "service-identity",
    "orchestrator/token",
    { header: "authorization", method: "POST" },
  );
  report(
    engineOk !== 401 && engineOk !== 0,
    "the engine accepts the orchestrator's own credential",
    String(engineOk),
  );
  report(
    statusWithVolumeToken(
      repoRoot,
      "http://schema-engine:8000/api/v1/validate",
      "project-service-credential",
      "orchestrator/token",
      { header: "authorization", method: "POST" },
    ) === 401,
    "the engine refuses another callee's token (401)",
  );

  // Check 4: broker identity.
  const broker = run(repoRoot, [
    "compose",
    "exec",
    "-T",
    "sandbox-worker",
    "dotnet",
    "SandboxWorker.Host.dll",
    "--probe",
    "broker",
  ]);
  for (const line of (broker.stdout ?? "").trim().split("\n").filter(Boolean)) {
    const probe = JSON.parse(line);
    report(
      probe.pass === true,
      `broker ${probe.probe}: ${probe.description} → ${probe.probe === "B-control" ? "accepted" : "refused"}`,
    );
  }

  // Check 5: health and JSON logs.
  for (const service of ["sandbox-orchestrator", "sandbox-worker"]) {
    const info = inspect(repoRoot, service);
    report(info?.State.Health?.Status === "healthy", `${service} is healthy (/health/ready)`);
    const logs =
      run(repoRoot, ["compose", "logs", "--no-color", "--no-log-prefix", "--tail", "50", service])
        .stdout ?? "";
    const lines = logs.split("\n").filter((line) => line.trim());
    const json = lines.filter((line) => {
      try {
        JSON.parse(line);
        return true;
      } catch {
        return false;
      }
    });
    report(
      lines.length > 0 && json.length === lines.length,
      `${service} logs are JSON lines`,
      `${json.length}/${lines.length}`,
    );
  }

  // Check 6: secrets.
  const queue = statOnVolume(repoRoot, "sandbox-queue-credentials", [
    "orchestrator/password",
    "worker/password",
  ]);
  const state = statOnVolume(repoRoot, "sandbox-state-credentials", ["orchestrator/password"]);
  const admin = statOnVolume(repoRoot, "sandbox-db-credential", ["admin"]).admin;
  for (const [name, file] of [
    ["queue orchestrator", queue["orchestrator/password"]],
    ["queue worker", queue["worker/password"]],
    ["state orchestrator", state["orchestrator/password"]],
  ]) {
    report(
      file?.mode === "400" && file.uid === "10001",
      `the ${name} password is 0400, owner 10001`,
      file ? `${file.mode} ${file.uid}` : "missing",
    );
  }
  report(
    admin?.mode === "440" && admin.uid === "70" && admin.gid === "70",
    "sandbox_admin's password is 0440, owner 70:70",
    admin ? `${admin.mode} ${admin.uid}:${admin.gid}` : "missing",
  );
  const values = [
    readOnVolume(repoRoot, "sandbox-queue-credentials", "orchestrator/password"),
    readOnVolume(repoRoot, "sandbox-queue-credentials", "worker/password"),
    readOnVolume(repoRoot, "sandbox-state-credentials", "orchestrator/password"),
    readOnVolume(repoRoot, "sandbox-db-credential", "admin"),
    readOnVolume(repoRoot, "sandbox-orchestrator-credential", "gateway/token"),
    readOnVolume(repoRoot, "service-identity", "orchestrator/token"),
  ].filter(Boolean);
  const leaked = values.filter(
    (value) => spawnSync("git", ["grep", "-q", "-F", value], { cwd: repoRoot }).status === 0,
  );
  report(
    values.length === 6 && leaked.length === 0,
    "no sandbox password or token appears in a tracked file",
    `${values.length} values checked, ${leaked.length} found`,
  );
}

/** With --limits: the orchestrator runs with the default limits (FR-034; compose-stack §5). */
export function checkSandboxLimits(repoRoot, report) {
  const script =
    'fetch("http://sandbox-orchestrator:8080/health/ready").then(r=>r.json()).then(b=>console.log(JSON.stringify(b.limits??null)),()=>console.log("null"))';
  const result = run(repoRoot, ["compose", "exec", "-T", "api-gateway", "node", "-e", script]);
  let limits;
  try {
    limits = JSON.parse((result.stdout ?? "").trim());
  } catch {
    limits = null;
  }
  report(
    limits?.timeSeconds === 30 &&
      limits?.unfinishedPerUser === 1 &&
      limits?.runsPerHour === 20 &&
      limits?.waiting === 50 &&
      limits?.retentionSeconds === 86400,
    "the orchestrator runs with the default limits (30 s, 1 unfinished, 20 per hour, 50 waiting, 24 h)",
    JSON.stringify(limits),
  );
}
