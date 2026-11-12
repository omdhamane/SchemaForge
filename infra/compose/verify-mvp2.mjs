/**
 * Feature 004 stack checks (T024; specs/004-identity-projects/contracts/compose-stack.md §3),
 * called by verify-stack.mjs. Checks 1 – 7 of that section, plus the Compose version
 * (volume subpaths need Compose 2.23 or later) and, with `--limits`, check 9 only.
 *
 * Nothing here prints a password, token or key: generated values are compared, never shown.
 */
import { execFileSync, spawnSync } from "node:child_process";

const PROJECT = "schemaforge";
const DB_IMAGE = "schemaforge/postgres:local";

export const MVP2_SERVICES = {
  "identity-db": { user: "70:70", networks: ["identity-data"] },
  "identity-service": { user: "10001:10001", networks: ["identity-data", "internal"] },
  "project-db": { user: "70:70", networks: ["project-data"] },
  "project-service": { user: "10001:10001", networks: ["internal", "project-data"] },
};
export const MVP2_JOBS = {
  "identity-migrate": { user: "10001:10001", networks: ["identity-data"] },
  "project-migrate": { user: "10001:10001", networks: ["project-data"] },
};

export function run(repoRoot, args, options = {}) {
  return spawnSync("docker", args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 60_000,
    ...options,
  });
}

function out(repoRoot, ...args) {
  return execFileSync("docker", args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function inspectService(repoRoot, service, all = false) {
  const id = out(repoRoot, "compose", "ps", ...(all ? ["-a"] : []), "-q", service);
  if (!id) return null;
  return JSON.parse(out(repoRoot, "inspect", id.split("\n")[0]))[0];
}

/** `major.minor` of `docker compose version --short`, compared numerically. */
function composeAtLeast(version, major, minor) {
  const [a = 0, b = 0] = version.replace(/^v/, "").split(".").map(Number);
  return a > major || (a === major && b >= minor);
}

/** Hardening and ports of one new container (check 1, 2). */
export function checkHardening(repoRoot, report, service, expected, info) {
  const label = (text) => `${service}: ${text}`;
  report(
    info.Config.User === expected.user,
    label(`runs as ${expected.user}`),
    `user "${info.Config.User}"`,
  );
  report(info.HostConfig.ReadonlyRootfs === true, label("root filesystem is read-only"));
  report(
    (info.HostConfig.CapDrop ?? []).map((c) => c.toUpperCase()).includes("ALL"),
    label("all capabilities dropped"),
  );
  report(
    (info.HostConfig.SecurityOpt ?? []).some((o) => /^no-new-privileges(:true)?$/.test(o)),
    label("privilege escalation disabled"),
  );
  report(
    !(info.Mounts ?? []).some((m) => m.Type === "bind" || /docker\.sock/.test(m.Source ?? "")),
    label("no host directories or Docker socket mounted"),
  );
  const published = Object.values(info.NetworkSettings.Ports ?? {}).flatMap((v) => v ?? []);
  report(published.length === 0, label("publishes no port"), JSON.stringify(published));
  const joined = Object.keys(info.NetworkSettings.Networks ?? {}).sort();
  const want = expected.networks.map((n) => `${PROJECT}_${n}`).sort();
  report(
    JSON.stringify(joined) === JSON.stringify(want),
    label(`joins exactly ${expected.networks.join(" + ")}`),
    JSON.stringify(joined),
  );
}

/** pg_isready from a throwaway container on `network`; true when the database answers. */
function databaseReachableFrom(repoRoot, network, host) {
  const result = run(repoRoot, [
    "run",
    "--rm",
    "--network",
    `${PROJECT}_${network}`,
    "--read-only",
    "--cap-drop",
    "ALL",
    "--user",
    "70:70",
    "--entrypoint",
    "pg_isready",
    DB_IMAGE,
    "-q",
    "-t",
    "3",
    "-h",
    host,
  ]);
  return result.status === 0;
}

/** TCP connect from inside the running gateway container (Node is the only tool it has). */
function gatewayConnects(repoRoot, host, port) {
  const script = `const s=require("net").connect(${port},${JSON.stringify(host)});s.setTimeout(3000);s.on("connect",()=>process.exit(0));s.on("timeout",()=>process.exit(1));s.on("error",()=>process.exit(1));`;
  return run(repoRoot, ["compose", "exec", "-T", "api-gateway", "node", "-e", script]).status === 0;
}

/** `stat` output for files on a volume, read by a throwaway container (as root, read-only mount). */
export function statOnVolume(repoRoot, volume, paths) {
  const result = run(repoRoot, [
    "run",
    "--rm",
    "--read-only",
    "--cap-drop",
    "ALL",
    "--cap-add",
    "DAC_OVERRIDE",
    "--user",
    "0:0",
    "-v",
    `${PROJECT}_${volume}:/v:ro`,
    "--entrypoint",
    "stat",
    DB_IMAGE,
    "-c",
    "%n %a %u %g",
    ...paths.map((p) => `/v/${p}`),
  ]);
  const lines = {};
  for (const line of (result.stdout ?? "").trim().split("\n").filter(Boolean)) {
    const [name, mode, uid, gid] = line.split(" ");
    lines[name.replace(/^\/v\//, "")] = { mode, uid, gid };
  }
  return lines;
}

export function readOnVolume(repoRoot, volume, path) {
  const result = run(repoRoot, [
    "run",
    "--rm",
    "--read-only",
    "--cap-drop",
    "ALL",
    "--cap-add",
    "DAC_OVERRIDE",
    "--user",
    "0:0",
    "-v",
    `${PROJECT}_${volume}:/v:ro`,
    "--entrypoint",
    "cat",
    DB_IMAGE,
    `/v/${path}`,
  ]);
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * Status codes of requests from inside the gateway container (check 4). The service token is read
 * there from the gateway's own volume and never leaves the container or appears in the output.
 */
function statusesFromGateway(repoRoot) {
  const script = `
const fs = require("fs");
const token = (f) => fs.readFileSync(f, "utf8").trim();
const get = (url, headers = {}) => fetch(url, { headers }).then((r) => r.status, () => 0);
(async () => {
  const projectToken = token("/run/sf-project-service/token");
  console.log(JSON.stringify({
    identityNoCredential: await get("http://identity-service:8080/api/v1/auth/me"),
    projectNoCredential: await get("http://project-service:8080/api/v1/projects"),
    projectNoUser: await get("http://project-service:8080/api/v1/projects", { "x-sf-service-token": projectToken }),
  }));
})();`;
  const result = run(repoRoot, ["compose", "exec", "-T", "api-gateway", "node", "-e", script]);
  try {
    return JSON.parse((result.stdout ?? "").trim());
  } catch {
    return null;
  }
}

/**
 * Runs one statement as projects_app in a throwaway container on project-data (check 5); the
 * password is read from the credential volume inside that container. Returns psql's stderr and
 * exit status.
 */
function asProjectsApp(repoRoot, statement) {
  const result = run(repoRoot, [
    "run",
    "--rm",
    "--network",
    `${PROJECT}_project-data`,
    "--read-only",
    "--cap-drop",
    "ALL",
    "--user",
    "70:70",
    "-v",
    `${PROJECT}_project-db-credentials:/v:ro`,
    "-e",
    `SQL=${statement}`,
    "--entrypoint",
    "sh",
    DB_IMAGE,
    "-c",
    'PGPASSWORD="$(cat /v/app/password)" psql -X -q -v ON_ERROR_STOP=1 -h project-db -U projects_app -d projects -c "$SQL"',
  ]);
  return { status: result.status, stderr: result.stderr ?? "" };
}

/** The effective sign-in and sign-up limits, from identity-service's readiness (check 9). */
export function readLimits(repoRoot) {
  const script =
    'fetch("http://identity-service:8080/health/ready").then(r=>r.json()).then(b=>{console.log(JSON.stringify(b.limits??null))},()=>console.log("null"))';
  const result = run(repoRoot, ["compose", "exec", "-T", "api-gateway", "node", "-e", script]);
  try {
    return JSON.parse((result.stdout ?? "").trim());
  } catch {
    return null;
  }
}

export function checkDefaultLimits(repoRoot, report) {
  const limits = readLimits(repoRoot);
  report(
    limits?.signUpPerHour === 5 && limits?.signInClientFailures === 20,
    "identity-service runs with the default limits (5 sign-ups per hour, 20 failures per 15 min)",
    JSON.stringify(limits),
  );
}

export async function checkMvp2(repoRoot, report) {
  // Compose version (plan risk: volume subpaths).
  const version = run(repoRoot, ["compose", "version", "--short"]).stdout?.trim() ?? "";
  report(
    composeAtLeast(version, 2, 23),
    "Docker Compose supports volume subpaths (2.23 or later)",
    version,
  );

  // Checks 1 and 2: hardening, users, ports, networks.
  for (const [service, expected] of Object.entries(MVP2_SERVICES)) {
    const info = inspectService(repoRoot, service);
    if (!info) {
      report(false, `${service} container is running`);
      continue;
    }
    checkHardening(repoRoot, report, service, expected, info);
  }
  for (const [job, expected] of Object.entries(MVP2_JOBS)) {
    const info = inspectService(repoRoot, job, true);
    if (!info) {
      report(false, `${job} ran`, "no container");
      continue;
    }
    report(
      info.State.Status === "exited" && info.State.ExitCode === 0,
      `${job} exited with 0`,
      `${info.State.Status}, exit ${info.State.ExitCode}`,
    );
    checkHardening(repoRoot, report, job, expected, info);
  }

  // Check 3: reachability between networks. Positive controls first, so "unreachable" means
  // isolation, not a stopped database.
  for (const [db, network] of [
    ["identity-db", "identity-data"],
    ["project-db", "project-data"],
  ]) {
    const inside = databaseReachableFrom(repoRoot, network, db);
    report(inside, `${db} answers on its own network ${network} (positive control)`);
    if (!inside) continue;
    report(
      !databaseReachableFrom(repoRoot, "internal", db),
      `${db} is unreachable from the internal network`,
    );
    report(!gatewayConnects(repoRoot, db, 5432), `the API gateway cannot connect to ${db}:5432`);
  }
  report(
    !databaseReachableFrom(repoRoot, "identity-data", "project-db"),
    "project-db is unreachable from identity-data",
  );
  report(
    !databaseReachableFrom(repoRoot, "project-data", "identity-db"),
    "identity-db is unreachable from project-data",
  );

  // Check 4: each service authorizes itself (FR-042, SC-009).
  const statuses = statusesFromGateway(repoRoot);
  report(
    statuses?.identityNoCredential === 401,
    "identity-service answers 401 without the service credential",
    JSON.stringify(statuses?.identityNoCredential),
  );
  report(
    statuses?.projectNoCredential === 401,
    "project-service answers 401 without the service credential",
    JSON.stringify(statuses?.projectNoCredential),
  );
  report(
    statuses?.projectNoUser === 401,
    "project-service answers 401 with the service credential but no user token",
    JSON.stringify(statuses?.projectNoUser),
  );

  // Check 5: the runtime role can't change history or the schema. A positive control first.
  const select = asProjectsApp(repoRoot, "SELECT count(*) FROM revisions");
  report(
    select.status === 0,
    "projects_app can read revisions (positive control)",
    select.stderr.trim(),
  );
  if (select.status === 0) {
    for (const [label, statement] of [
      ["UPDATE revisions", "UPDATE revisions SET kind = kind WHERE false"],
      ["DELETE FROM revisions", "DELETE FROM revisions WHERE false"],
      ["CREATE TABLE", "CREATE TABLE sf_verify_probe (id int)"],
    ]) {
      const refused = asProjectsApp(repoRoot, statement);
      report(
        refused.status !== 0 && /permission denied/.test(refused.stderr),
        `projects_app is refused ${label}`,
        refused.stderr.trim().split(/\r?\n/)[0],
      );
    }
  }

  // Check 6: file modes on the credential and key volumes.
  for (const prefix of ["identity", "project"]) {
    const files = statOnVolume(repoRoot, `${prefix}-db-credentials`, [
      "owner/password",
      "app/password",
      "superuser/password",
    ]);
    for (const role of ["owner", "app", "superuser"]) {
      const file = files[`${role}/password`];
      report(
        file?.mode === "440" && file.uid === "70" && file.gid === "70",
        `${prefix}-db-credentials ${role}/password is 0440, owner 70:70 (no access for others)`,
        file ? `${file.mode} ${file.uid}:${file.gid}` : "missing",
      );
    }
    // One token per caller since feature 005 (ADR-0014).
    const callers = prefix === "project" ? ["gateway", "orchestrator"] : ["gateway"];
    const tokens = statOnVolume(
      repoRoot,
      `${prefix}-service-credential`,
      callers.map((caller) => `${caller}/token`),
    );
    for (const caller of callers) {
      const token = tokens[`${caller}/token`];
      report(
        token?.mode === "400" && token.uid === "10001",
        `${prefix}-service-credential ${caller}/token is 0400, owner 10001`,
        token ? `${token.mode} ${token.uid}:${token.gid}` : "missing",
      );
    }
  }
  const jwks = statOnVolume(repoRoot, "identity-public-keys", ["jwks.json"])["jwks.json"];
  report(
    jwks?.mode === "444" && jwks.uid === "10001",
    "identity-public-keys jwks.json is 0444 (public key only), owner 10001",
    jwks ? `${jwks.mode} ${jwks.uid}:${jwks.gid}` : "missing",
  );
  const jwksText = readOnVolume(repoRoot, "identity-public-keys", "jwks.json") ?? "";
  report(
    jwksText !== "" && !/"d"\s*:/.test(jwksText),
    "the JWKS file holds no private key parameter",
  );

  // Check 7: nothing generated is in the repository.
  const tracked = execFileSync("git", ["ls-files"], { cwd: repoRoot, encoding: "utf8" }).split(
    "\n",
  );
  report(!tracked.some((f) => /(^|\/)\.env$/.test(f)), "no .env file is tracked by git");
  const secrets = [];
  for (const prefix of ["identity", "project"]) {
    for (const role of ["owner", "app", "superuser"]) {
      const value = readOnVolume(repoRoot, `${prefix}-db-credentials`, `${role}/password`);
      if (value) secrets.push(value);
    }
    for (const caller of prefix === "project" ? ["gateway", "orchestrator"] : ["gateway"]) {
      const token = readOnVolume(repoRoot, `${prefix}-service-credential`, `${caller}/token`);
      if (token) secrets.push(token);
    }
  }
  const leaked = secrets.filter(
    (secret) => spawnSync("git", ["grep", "-q", "-F", secret], { cwd: repoRoot }).status === 0,
  );
  report(
    secrets.length === 9 && leaked.length === 0,
    "no generated password or service token appears in a tracked file",
    `${secrets.length} values checked, ${leaked.length} found`,
  );
  const keyFiles = spawnSync("git", ["grep", "-l", "-E", "BEGIN (EC |RSA )?PRIVATE KEY"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).stdout.trim();
  report(keyFiles === "", "no private key is tracked by git", keyFiles);
}
