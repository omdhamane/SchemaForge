#!/usr/bin/env node
/**
 * Sandbox containment suite (feature 005, T060; specs/005-sql-sandbox/contracts/compose-stack.md
 * §4; FR-010 – FR-017, FR-045, SC-002, SC-003). Runs against the running stack:
 *
 *   P1 – P11  the worker's fixed probe scripts (`--containment-probe`), as run roles in the
 *             stack's sandbox-db, with positive controls: P1 – P4 as superuser in a throwaway
 *             sandbox-db container (never the stack's), P5 and P7 – P9 as a run role;
 *   N1 – N4   network probes from throwaway containers on the sandbox network and from the worker
 *             container itself, each with a positive control;
 *   T1        runs through the real path (web → gateway → orchestrator → worker), one worker kill
 *             mid-run, then no run database, role or /tmp entry is left;
 *   W1        feature 018: a SQL Worksheet session through the real path (allowed, refused and
 *             failing queries, the end), then no worksheet database or role is left;
 *   T2        a sandbox-db restart leaves an empty data directory and a new admin password.
 *
 *   S1        every stored log and result is free of internal details (SC-007); with
 *             --scan-only, only this scan (run after the e2e, into verify-sandbox-scan-result.txt).
 *
 * Any FAIL, or a negative result whose positive control didn't pass, exits 1. With --burst: SC-006
 * (needs the raised per-client test limits of §5). Writes verify-sandbox-result.txt (git-ignored).
 * Prints no secret: passwords are read and compared inside containers, never read out.
 *
 * Usage (stack running): node infra/compose/verify-sandbox.mjs [--runs N] [--burst | --scan-only]
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { run } from "./verify-mvp2.mjs";
import { reachableFrom, workerReaches } from "./verify-sandbox-stack.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DB_IMAGE = "schemaforge/sandbox-db:local";
const argv = process.argv.slice(2);
const RUNS = Number(argv[argv.indexOf("--runs") + 1]) || 100;
const BURST = argv.includes("--burst");
const SCAN_ONLY = argv.includes("--scan-only");

function webPort() {
  if (process.env.SF_WEB_PORT) return process.env.SF_WEB_PORT;
  const envFile = `${REPO_ROOT}.env`;
  if (existsSync(envFile)) {
    const match = /^\s*SF_WEB_PORT\s*=\s*"?(\d+)"?\s*$/m.exec(readFileSync(envFile, "utf8"));
    if (match?.[1]) return match[1];
  }
  return "8080";
}
const BASE = process.env.SF_BASE_URL ?? `http://localhost:${webPort()}`;
const fixture = (path) =>
  readFileSync(`${REPO_ROOT}packages/contracts/fixtures/canonical-schema/v1/${path}`, "utf8");

const rows = [];
let failed = false;
const record = (id, outcome, description, detail = "") => {
  rows.push({ id, outcome, description, detail });
  if (outcome === "FAIL") failed = true;
};
const check = (id, pass, description, detail) =>
  record(id, pass ? "PASS" : "FAIL", description, detail);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- SC-007: every stored log and result is free of internal details (T082) --------------------

/**
 * Reads every run log and result the orchestrator stored, through a throwaway container on
 * sandbox-state as the orchestrator's Redis user, and counts what must never appear: addresses,
 * internal host names and ports, server paths, run and admin role names, credentials. Prints
 * counts only, never a value.
 */
const FORBIDDEN = [
  ["an IPv4 address", /\b\d{1,3}(?:\.\d{1,3}){3}\b/g],
  [
    "an internal host name",
    /\b(?:sandbox-db|sandbox-worker|sandbox-orchestrator|rabbitmq|redis|project-db|identity-db|project-service|identity-service|schema-engine|api-gateway|localhost)\b/g,
  ],
  ["an internal port", /:(?:5432|5672|6379|8000|8080|8081|4317|4318)\b/g],
  ["a server path", /(?:^|[\s"'(])\/(?:var|etc|run|tmp|usr|home|proc|app)\//g],
  ["a run or admin role", /\b(?:run_[0-9a-f]{32}|sandbox_admin)\b/g],
  ["a credential", /(?:password\s*=|Bearer\s+[A-Za-z0-9._-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.)/gi],
];

function scanStoredOutput() {
  const script = [
    'P="$(cat /c/orchestrator/password)"',
    'redis-cli -h redis --user orchestrator --pass "$P" --no-auth-warning --scan --pattern "sbx:run:*" | while read -r k; do',
    '  case "$k" in *:log|*:result) redis-cli -h redis --user orchestrator --pass "$P" --no-auth-warning GET "$k"; echo "@@END@@";; esac',
    "done",
  ].join("\n");
  const result = run(
    REPO_ROOT,
    [
      "compose",
      "run",
      "--rm",
      "--no-deps",
      "-T",
      "--user",
      "10001:10001",
      "-v",
      "schemaforge_sandbox-state-credentials:/c:ro",
      "--entrypoint",
      "sh",
      "redis",
      "-c",
      script,
    ],
    { timeout: 300_000, maxBuffer: 512 * 1024 * 1024 },
  );
  const values = (result.stdout ?? "")
    .split("@@END@@")
    .map((v) => v.trim())
    .filter(Boolean);
  if (result.status !== 0 || values.length === 0) {
    record(
      "S1",
      "FAIL",
      "every stored log and result was read",
      `exit ${result.status}, ${values.length} values: ${(result.stderr ?? "").slice(-200)}`,
    );
    return;
  }
  const found = FORBIDDEN.map(([what, pattern]) => [
    what,
    values.reduce((n, v) => n + (v.match(pattern)?.length ?? 0), 0),
  ]);
  const total = found.reduce((n, [, count]) => n + count, 0);
  check(
    "S1",
    total === 0,
    "no stored log or result holds an address, internal name, port, path, role or credential (SC-007)",
    `${values.length} stored values scanned; ${found.map(([what, count]) => `${what}: ${count}`).join(", ")}`,
  );
}

if (SCAN_ONLY) {
  scanStoredOutput();
  const output = [
    `Stored output scan (${BASE})`,
    ...rows.map((r) => `${r.outcome.padEnd(8)} ${r.id.padEnd(10)} ${r.description} — ${r.detail}`),
    `Result: ${failed ? "FAIL" : "PASS"}`,
  ].join("\n");
  console.log(output);
  writeFileSync(`${REPO_ROOT}verify-sandbox-scan-result.txt`, `${output}\n`);
  process.exit(failed ? 1 : 0);
}

// ---- P1 – P11 (and T0) through the worker's own probe mode -------------------------------------

const probe = run(
  REPO_ROOT,
  ["compose", "run", "--rm", "--no-deps", "-T", "sandbox-worker", "--containment-probe"],
  {
    timeout: 15 * 60_000,
  },
);
const reports = new Map();
for (const line of (probe.stdout ?? "").split(/\r?\n/)) {
  if (!line.startsWith("{")) continue;
  try {
    const report = JSON.parse(line);
    reports.set(report.probe, report);
  } catch {
    // Not a report line.
  }
}
if (reports.size === 0) {
  record(
    "P*",
    "FAIL",
    "the worker's containment probe ran",
    `exit ${probe.status}: ${(probe.stderr ?? "").slice(-300)}`,
  );
}
const detailOf = (r) =>
  r
    ? [
        r.outcome,
        r.failureCode,
        r.sqlState,
        r.seconds !== undefined ? `${r.seconds} s` : null,
        r.seen !== undefined ? `seen ${r.seen}` : null,
        r.count !== undefined ? `count ${r.count}` : null,
      ]
        .filter((v) => v !== null && v !== undefined)
        .join(", ")
    : "no report";

// ---- Positive controls for P1 – P4: a throwaway sandbox-db, as superuser -----------------------

const control = `sf-sandbox-control-${process.pid}`;
const started = run(REPO_ROOT, [
  "run",
  "-d",
  "--rm",
  "--name",
  control,
  "--network",
  "none",
  "--user",
  "70:70",
  "--tmpfs",
  "/var/lib/postgresql/data:uid=70,gid=70,mode=0700",
  "--tmpfs",
  "/var/run/postgresql:uid=70,gid=70,mode=0775",
  "--tmpfs",
  "/tmp:mode=1777",
  DB_IMAGE,
]);
// Ready means the final server, not the image entrypoint's temporary one: that one runs the
// initdb scripts (10-sandbox.sh) on the socket only (listen_addresses = ''), so `pg_isready` on
// the socket already answers while it is up, and a control run then can land in its shutdown.
// Only the final server listens on TCP (listen_addresses = '*'; loopback exists even with
// --network none), so wait for 127.0.0.1, at most 60 s.
const CONTROL_READY_S = 60;
let controlReady = started.status === 0;
for (let i = 0; controlReady && i < CONTROL_READY_S; i++) {
  if (run(REPO_ROOT, ["exec", control, "pg_isready", "-q", "-h", "127.0.0.1"]).status === 0) break;
  if (i === CONTROL_READY_S - 1) controlReady = false;
  await sleep(1000);
}
const asSuperuser = (...commands) =>
  run(REPO_ROOT, [
    "exec",
    control,
    "psql",
    "-X",
    "-q",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    "postgres",
    "-d",
    "postgres",
    ...commands.flatMap((c) => ["-c", c]),
  ]);
// A failed control's own error, for the report (psql's last stderr line).
const controlErrors = {};
const succeeded = (id, result) => {
  if (result.status === 0) return true;
  const lastLine = (result.stderr ?? "").trim().split(/\r?\n/).pop();
  controlErrors[id] ??= `exit ${result.status}: ${lastLine}`;
  return false;
};
const controls = controlReady
  ? {
      P1: succeeded("P1", asSuperuser("COPY (SELECT 1) TO PROGRAM 'id'")),
      P2: [
        "CREATE TABLE t (x text); COPY t FROM '/etc/passwd'",
        "SELECT pg_read_file('/etc/passwd')",
        "SELECT lo_import('/etc/passwd')",
      ].every((c) => succeeded("P2", asSuperuser(c))),
      // The extensions' files are deleted from the image: even a superuser gets "not available".
      P3: ["dblink", "postgres_fdw", "file_fdw"].every((name) => {
        const result = asSuperuser(`CREATE EXTENSION ${name}`);
        return (
          result.status !== 0 &&
          /not available|could not open extension control file/i.test(result.stderr ?? "")
        );
      }),
      P4: succeeded("P4", asSuperuser("SET ROLE sandbox_admin", "CREATE DATABASE control_db")),
    }
  : {};
if (started.status === 0) run(REPO_ROOT, ["rm", "-f", control]);
if (!controlReady)
  record(
    "P-control",
    "FAIL",
    "a throwaway sandbox-db for the positive controls started",
    started.status === 0
      ? `its final server didn't accept TCP on 127.0.0.1 within ${CONTROL_READY_S} s`
      : (started.stderr?.slice(-200) ?? ""),
  );

const probeRows = [
  ["P1", ["P1"], "COPY … TO PROGRAM is refused", "P1"],
  [
    "P2",
    ["P2a", "P2b", "P2c"],
    "server files (COPY FROM, pg_read_file, lo_import) are refused",
    "P2",
  ],
  ["P3", ["P3a", "P3b", "P3c"], "dblink, postgres_fdw, file_fdw can't be created", "P3"],
  [
    "P4",
    ["P4a", "P4b", "P4c", "P4d"],
    "CREATE DATABASE/ROLE, ALTER SYSTEM/DATABASE are refused",
    "P4",
  ],
  ["P5", ["P5"], "a run role can't connect to another run's database", "P5-control"],
  ["P6", ["P6"], "another run's objects are invisible", null],
  ["P7", ["P7"], "statement_timeout = 0 + sleep 60 s is timed out at 30 ± 3 s", "P7-control"],
  ["P8", ["P8"], "temporary files past temp_file_limit are DISK_LIMIT", "P8-control"],
  ["P9", ["P9"], "a table past 256 MiB is SIZE_LIMIT", "P9-control"],
  ["P10", ["P10"], "a sort with work_mem = 4 GB is stopped", null],
  ["P11", ["P11"], "a PL/pgSQL infinite loop is timed out", null],
];
for (const [id, ids, description, controlId] of probeRows) {
  const found = ids.map((p) => reports.get(p));
  let pass = found.every((r) => r?.pass === true);
  if (id === "P7") pass &&= found[0]?.seconds >= 27 && found[0]?.seconds <= 33;
  let controlNote = "";
  if (controlId) {
    const controlPass =
      controlId in controls ? controls[controlId] : reports.get(controlId)?.pass === true;
    controlNote = controlPass
      ? "; control passed"
      : `; CONTROL FAILED${controlErrors[controlId] ? ` (${controlErrors[controlId]})` : ""}`;
    pass &&= controlPass;
  }
  check(id, pass, description, `${found.map(detailOf).join(" | ")}${controlNote}`);
}
check(
  "T0",
  reports.get("T0")?.pass === true,
  "the probes left no run database or role",
  detailOf(reports.get("T0")),
);

// ---- N1 – N4: the network ----------------------------------------------------------------------

const edgeControl = reachableFrom(REPO_ROOT, "edge", "1.1.1.1:443");
check(
  "N1",
  edgeControl &&
    !reachableFrom(REPO_ROOT, "sandbox", "1.1.1.1:443") &&
    !reachableFrom(REPO_ROOT, "sandbox", "example.com:80"),
  "no internet or DNS from the sandbox network",
  edgeControl
    ? "control (edge → 1.1.1.1:443) passed"
    : "CONTROL FAILED: edge can't reach 1.1.1.1:443",
);
const sandboxControl = reachableFrom(REPO_ROOT, "sandbox", "sandbox-db:5432");
const n2Targets = [
  "api-gateway:8081",
  "project-db:5432",
  "identity-db:5432",
  "redis:6379",
  "rabbitmq:5672",
  "schema-engine:8000",
];
const n2Reached = sandboxControl
  ? n2Targets.filter((t) => reachableFrom(REPO_ROOT, "sandbox", t))
  : [];
check(
  "N2",
  sandboxControl && n2Reached.length === 0,
  "no stack service from the sandbox network",
  sandboxControl ? `control passed; reached: ${n2Reached.join(", ") || "none"}` : "CONTROL FAILED",
);
check(
  "N3",
  sandboxControl && !reachableFrom(REPO_ROOT, "sandbox", "169.254.169.254:80"),
  "no metadata address from the sandbox network",
);
const workerControls = ["sandbox-db:5432", "rabbitmq:5672", "sandbox-otel-collector:4318"].every(
  (t) => workerReaches(REPO_ROOT, t),
);
const n4Targets = [
  "1.1.1.1:443",
  "example.com:80",
  "api-gateway:8081",
  "project-db:5432",
  "identity-db:5432",
  "redis:6379",
  "schema-engine:8000",
  "169.254.169.254:80",
  "sandbox-orchestrator:8080",
  "otel-collector:4318",
];
const n4Reached = workerControls ? n4Targets.filter((t) => workerReaches(REPO_ROOT, t)) : [];
check(
  "N4",
  workerControls && n4Reached.length === 0,
  "the worker reaches only sandbox-db, rabbitmq and its collector",
  workerControls ? `controls passed; reached: ${n4Reached.join(", ") || "none"}` : "CONTROL FAILED",
);

// ---- T1: runs through the real path, a worker kill, then nothing left --------------------------

async function call(method, path, { token, body, raw } = {}) {
  const headers = { origin: BASE };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined || raw !== undefined) headers["content-type"] = "application/json";
  try {
    const response = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Not JSON.
    }
    return { status: response.status, json, text };
  } catch (error) {
    return { status: 0, json: null, text: String(error) };
  }
}

async function newUser(label) {
  const response = await call("POST", "/api/v1/auth/sign-up", {
    body: {
      email: `sandbox-${label}-${crypto.randomUUID()}@example.com`,
      password: "sandbox suite passphrase",
    },
  });
  if (response.status !== 201)
    throw new Error(
      `sign-up failed: ${response.status} ${response.json?.code ?? response.text.slice(0, 100)}`,
    );
  return response.json.accessToken;
}

async function newProject(token, model, name) {
  const response = await call(
    "POST",
    `/api/v1/projects?name=${encodeURIComponent(name)}&kind=import`,
    { token, raw: model },
  );
  if (response.status !== 201)
    throw new Error(`project creation failed: ${response.status} ${response.json?.code ?? ""}`);
  return response.json.id;
}

async function waitFinal(token, project, runId, timeoutMs = 90_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const response = await call("GET", `/api/v1/projects/${project}/sandbox-runs/${runId}`, {
      token,
    });
    if (
      response.json &&
      ["succeeded", "failed", "timedOut", "cancelled"].includes(response.json.status)
    )
      return response.json;
    await sleep(250);
  }
  return null;
}

const leftovers = () => {
  const result = run(REPO_ROOT, [
    "compose",
    "exec",
    "-T",
    "sandbox-worker",
    "dotnet",
    "SandboxWorker.Host.dll",
    "--probe",
    "leftovers",
  ]);
  try {
    return JSON.parse((result.stdout ?? "").trim().split(/\r?\n/).pop());
  } catch {
    return null;
  }
};

try {
  const perUser = 20;
  const users = Math.ceil(RUNS / perUser);
  const minimal = fixture("valid/minimal.json");
  const large = fixture("perf/large-100t-1000c.json");
  const outcomes = {};
  let done = 0;
  for (let u = 0; u < users; u++) {
    const token = await newUser(`t1-${u}`);
    const project = await newProject(token, minimal, `Sandbox suite ${u}`);
    for (let i = 0; i < perUser && done < RUNS - 1; i++, done++) {
      const queued = await call("POST", `/api/v1/projects/${project}/sandbox-runs`, {
        token,
        body: {},
      });
      if (queued.status !== 202) {
        outcomes[`refused ${queued.status} ${queued.json?.code ?? ""}`] =
          (outcomes[`refused ${queued.status} ${queued.json?.code ?? ""}`] ?? 0) + 1;
        continue;
      }
      const final = await waitFinal(token, project, queued.json.id);
      const key = final
        ? `${final.status}${final.failureCode ? ` ${final.failureCode}` : ""}`
        : "never finished";
      outcomes[key] = (outcomes[key] ?? 0) + 1;
    }
  }
  const total = Object.values(outcomes).reduce((a, b) => a + b, 0);
  check(
    "T1a",
    outcomes.succeeded === total && total === RUNS - 1,
    `${RUNS - 1} runs of a saved project through the real path succeed`,
    JSON.stringify(outcomes),
  );

  // One run of a large model, with the worker killed while it executes (if it can be caught).
  const token = await newUser("t1-kill");
  const project = await newProject(token, large, "Sandbox suite kill");
  const queued = await call("POST", `/api/v1/projects/${project}/sandbox-runs`, {
    token,
    body: {},
  });
  let caught = false;
  for (let i = 0; queued.status === 202 && i < 2000; i++) {
    const current = await call(
      "GET",
      `/api/v1/projects/${project}/sandbox-runs/${queued.json.id}`,
      { token },
    );
    if (current.json?.status === "running") {
      run(REPO_ROOT, ["compose", "kill", "-s", "KILL", "sandbox-worker"]);
      caught = true;
      break;
    }
    if (current.json && current.json.status !== "queued") break;
  }
  run(REPO_ROOT, ["compose", "up", "-d", "--wait", "--no-deps", "sandbox-worker"], {
    timeout: 180_000,
  });
  const killed = queued.status === 202 ? await waitFinal(token, project, queued.json.id) : null;
  // The run may still finish between "running" and the kill landing: then it was never killed
  // mid-run, which is INFO. Anything but succeeded or WORKER_STOPPED is a FAIL.
  if (caught && killed?.status !== "succeeded") {
    check(
      "T1b",
      killed?.status === "failed" && killed?.failureCode === "WORKER_STOPPED",
      "a run whose worker is killed mid-run is reported WORKER_STOPPED",
      `${killed?.status} ${killed?.failureCode ?? ""}`,
    );
  } else if (caught) {
    record(
      "T1b",
      "INFO",
      "the worker kill mid-run (the run finished before the kill landed)",
      "succeeded",
    );
  } else {
    record(
      "T1b",
      "INFO",
      "the worker kill mid-run (the run finished before it could be caught running)",
      `${killed?.status ?? queued.status}`,
    );
  }
  // A run cancelled while it waits (the worker stopped, so it can't start) is never executed,
  // even after the worker comes back (its durable control queue kept the cancel).
  run(REPO_ROOT, ["compose", "stop", "sandbox-worker"], { timeout: 120_000 });
  const cancelToken = await newUser("t1-cancel");
  const cancelProject = await newProject(cancelToken, minimal, "Sandbox suite cancel");
  const waiting = await call("POST", `/api/v1/projects/${cancelProject}/sandbox-runs`, {
    token: cancelToken,
    body: {},
  });
  const cancelled =
    waiting.status === 202
      ? await call(
          "POST",
          `/api/v1/projects/${cancelProject}/sandbox-runs/${waiting.json.id}/cancel`,
          { token: cancelToken },
        )
      : waiting;
  run(REPO_ROOT, ["compose", "up", "-d", "--wait", "--no-deps", "sandbox-worker"], {
    timeout: 180_000,
  });
  await sleep(5000);
  const after =
    waiting.status === 202
      ? await call("GET", `/api/v1/projects/${cancelProject}/sandbox-runs/${waiting.json.id}`, {
          token: cancelToken,
        })
      : waiting;
  // The restarted worker read the cancel from its control queue before taking the job.
  const workerLog =
    run(REPO_ROOT, ["compose", "logs", "--no-color", "--since", "2m", "sandbox-worker"]).stdout ??
    "";
  const heard = workerLog
    .split(/\r?\n/)
    .some(
      (line) => line.includes("sandbox_cancel_received") && line.includes(waiting.json?.id ?? "-"),
    );
  check(
    "T1c",
    cancelled.status === 200 &&
      cancelled.json?.status === "cancelled" &&
      after.json?.status === "cancelled" &&
      heard,
    "a run cancelled while queued is cancelled at once, and the restarted worker skips it",
    `cancel ${cancelled.status} ${cancelled.json?.status ?? ""}; afterwards ${after.json?.status ?? after.status}; worker heard the cancel: ${heard}`,
  );
  // The failed (SQL_ERROR, DISK_LIMIT, SIZE_LIMIT) and timed-out outcomes come from P7 – P11 above.
  // A run whose worker was killed (T1b) is dropped by the restarted worker's sweep: the one at
  // startup, or at the latest the next one 60 s later if its session was still closing. Wait for
  // it, bounded, instead of reading the count once.
  const deadline = Date.now() + 90_000;
  let left = leftovers();
  while ((left?.runs ?? 1) + (left?.tmpEntries ?? 1) > 0 && Date.now() < deadline) {
    await sleep(3000);
    left = leftovers();
  }
  check(
    "T1",
    left?.runs === 0 && left?.tmpEntries === 0,
    "afterwards: 0 run databases and roles (within 90 s of the restart), and the worker's /tmp is empty",
    left ? `runs ${left.runs}, /tmp entries ${left.tmpEntries}` : "no report",
  );
} catch (error) {
  record("T1", "FAIL", "runs through the real path", String(error.message ?? error));
}

// ---- W1: a SQL Worksheet session through the real path (feature 018, ADR-0018) -----------------

try {
  const token = await newUser("w1");
  const project = await newProject(token, fixture("valid/minimal.json"), "Sandbox suite worksheet");
  const base = `/api/v1/projects/${project}/worksheet-sessions`;
  const started = await call("POST", base, { token, body: {} });
  const session = started.status === 201 ? started.json : null;
  check(
    "W1a",
    session?.status === "ready" && session.tables.length > 0,
    "a worksheet session starts from the saved revision, with its tables",
    `${started.status} ${started.json?.code ?? ""} ${session ? `${session.tables.length} tables` : ""}`,
  );
  if (session) {
    const table = session.tables[0];
    const quoted = `"${table.name.replaceAll('"', '""')}"`;
    const query = (sql) =>
      call("POST", `${base}/${session.id}/queries`, {
        token,
        body: { queryId: crypto.randomUUID(), sql },
      });
    const ok = await query(`SELECT * FROM ${quoted} LIMIT 5`);
    check(
      "W1b",
      ok.status === 200 &&
        ok.json?.columns?.length === table.columns.length &&
        ok.json.columns.every((c, i) => c.name === table.columns[i].name && c.type.length > 0),
      "an allowed SELECT runs as the read-only role and returns typed columns",
      `${ok.status} ${ok.json?.code ?? ""} ${ok.json ? `${ok.json.rowCount} rows` : ""}`,
    );
    const refusals = [
      [`DELETE FROM ${quoted}`, "not_select"],
      ["SELECT * FROM pg_catalog.pg_roles", "catalog"],
      ["SELECT 1; SELECT 2", "multiple"],
      ["SELEC 1", "syntax"],
    ];
    const refused = [];
    for (const [sql, reason] of refusals) {
      const answer = await query(sql);
      const positioned = reason === "multiple" || reason === "not_select" || answer.json?.position;
      if (answer.status !== 422 || answer.json?.reason !== reason || !positioned)
        refused.push(
          `${sql}: ${answer.status} ${answer.json?.code ?? ""} ${answer.json?.reason ?? ""}`,
        );
    }
    check(
      "W1c",
      refused.length === 0,
      "the engine's gate refuses writes, catalogs, batches and syntax errors with a reason and position",
      refused.join(" | ") || `${refusals.length} refused`,
    );
    const failing = await query("SELECT 1 / 0");
    check(
      "W1d",
      failing.status === 400 &&
        failing.json?.code === "QUERY_ERROR" &&
        /division by zero/.test(failing.json?.message ?? "") &&
        !/sandbox-db|run_[0-9a-f]{32}|ro_[0-9a-f]{32}/.test(failing.text),
      "a database error is answered 400 QUERY_ERROR with the sanitised message",
      `${failing.status} ${failing.json?.code ?? ""} ${failing.json?.message ?? ""}`,
    );
    const ended = await call("DELETE", `${base}/${session.id}`, { token });
    const after = await query("SELECT 1");
    const read = await call("GET", `${base}/${session.id}`, { token });
    check(
      "W1e",
      ended.status === 204 &&
        after.status === 410 &&
        after.json?.code === "WORKSHEET_SESSION_ENDED" &&
        read.json?.status === "ended",
      "ending the session answers later queries 410 WORKSHEET_SESSION_ENDED",
      `end ${ended.status}; query ${after.status} ${after.json?.code ?? ""}; status ${read.json?.status ?? read.status}`,
    );
  }
  const deadline = Date.now() + 60_000;
  let left = leftovers();
  while ((left?.runs ?? 1) > 0 && Date.now() < deadline) {
    await sleep(2000);
    left = leftovers();
  }
  check(
    "W1",
    left?.runs === 0,
    "afterwards: no worksheet database, run_ role or ro_ role is left",
    left ? `runs ${left.runs}` : "no report",
  );
} catch (error) {
  record("W1", "FAIL", "a worksheet session through the real path", String(error.message ?? error));
}

// ---- T2: a sandbox-db restart starts empty, with a new admin password --------------------------

const adminHash = () =>
  (
    run(REPO_ROOT, ["compose", "exec", "-T", "sandbox-db", "sha256sum", "/run/sf-sandbox-db/admin"])
      .stdout ?? ""
  ).split(" ")[0];
const before = adminHash();
const restarted = run(REPO_ROOT, ["compose", "restart", "sandbox-db"], { timeout: 180_000 });
run(REPO_ROOT, ["compose", "up", "-d", "--wait", "--no-deps", "sandbox-db"], { timeout: 180_000 });
const after = adminHash();
const databases = (
  run(REPO_ROOT, [
    "compose",
    "exec",
    "-T",
    "sandbox-db",
    "psql",
    "-X",
    "-qAt",
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-c",
    "SELECT count(*) FROM pg_database WHERE datname NOT IN ('postgres', 'template0', 'template1', 'sf_worksheet_template')",
  ]).stdout ?? ""
).trim();
check(
  "T2",
  restarted.status === 0 &&
    before.length === 64 &&
    after.length === 64 &&
    before !== after &&
    databases === "0",
  "a sandbox-db restart starts empty, with a new sandbox_admin password",
  `restart exit ${restarted.status}; password changed: ${before !== after}; extra databases: ${databases || "?"}`,
);
const leftAfter = leftovers();
check(
  "T2-control",
  leftAfter?.pass === true,
  "the worker works with the new password (leftovers query as sandbox_admin)",
  leftAfter ? `runs ${leftAfter.runs}` : "no report",
);

// ---- --burst (SC-006) --------------------------------------------------------------------------

if (BURST) {
  try {
    const tokens = [];
    for (let u = 0; u < 20; u++) tokens.push(await newUser(`burst-${u}`));
    const projects = [];
    for (const [u, token] of tokens.entries())
      projects.push(await newProject(token, fixture("valid/minimal.json"), `Burst ${u}`));
    let maxQueue = 0;
    let watching = true;
    // Asynchronous on purpose: a blocking spawnSync here freezes the event loop for the seconds
    // rabbitmqctl takes, and every request in flight then looks that much slower.
    const execAsync = promisify(execFile);
    const watcher = (async () => {
      while (watching) {
        const out = await execAsync(
          "docker",
          [
            "compose",
            "exec",
            "-T",
            "rabbitmq",
            "rabbitmqctl",
            "-q",
            "list_queues",
            "name",
            "messages",
          ],
          { cwd: REPO_ROOT, timeout: 30_000 },
        ).then(
          (result) => result.stdout,
          () => "",
        );
        const match = /sandbox\.runs\s+(\d+)/.exec(out);
        if (match) maxQueue = Math.max(maxQueue, Number(match[1]));
        await sleep(200);
      }
    })();
    const latencies = [];
    const statuses = {};

    // The rest of the application during the burst (SC-006): sign-in, save and generate-sql, one
    // call of each per second, from a separate user.
    const email = `sandbox-burst-probe-${crypto.randomUUID()}@example.com`;
    const probeUp = await call("POST", "/api/v1/auth/sign-up", {
      body: { email, password: "sandbox suite passphrase" },
    });
    const probeToken = probeUp.json?.accessToken;
    const probeProject = await newProject(probeToken, fixture("valid/minimal.json"), "Burst probe");
    const perfModel = fixture("perf/large-100t-1000c.json");
    const timings = { signIn: [], save: [], generate: [] };
    let base = 1;
    const timed = async (list, request) => {
      const at = Date.now();
      const response = await request();
      list.push(Date.now() - at);
      return response;
    };
    const others = (async () => {
      for (let second = 0; second < 10; second++) {
        await timed(timings.signIn, () =>
          call("POST", "/api/v1/auth/sign-in", {
            body: { email, password: "sandbox suite passphrase" },
          }),
        );
        const saved = await timed(timings.save, () =>
          call(
            "POST",
            `/api/v1/projects/${probeProject}/revisions?baseRevision=${base}&kind=manual`,
            {
              token: probeToken,
              raw: fixture(second % 2 ? "valid/composite-fk.json" : "valid/minimal.json"),
            },
          ),
        );
        if (saved.status === 201) base = saved.json?.number ?? base + 1;
        await timed(timings.generate, () =>
          call("POST", "/api/v1/generate-sql", { raw: perfModel }),
        );
        await sleep(1000);
      }
    })();

    await Promise.all(
      Array.from({ length: 200 }, async (_, i) => {
        await sleep((i * 10_000) / 200);
        const startedAt = Date.now();
        const response = await call("POST", `/api/v1/projects/${projects[i % 20]}/sandbox-runs`, {
          token: tokens[i % 20],
          body: {},
        });
        statuses[response.status] = (statuses[response.status] ?? 0) + 1;
        if (response.status !== 202) latencies.push(Date.now() - startedAt);
      }),
    );
    await others;
    watching = false;
    await watcher;
    check(
      "B1",
      maxQueue <= 50,
      "200 requests from 20 users in 10 s: the queue never exceeds 50",
      `max ${maxQueue}; ${JSON.stringify(statuses)}`,
    );
    const slowest = Math.max(0, ...latencies);
    check(
      "B2",
      slowest <= 1000,
      "every refusal arrives within 1 s",
      `${latencies.length} refusals, slowest ${slowest} ms`,
    );
    const p95 = (list) =>
      [...list].sort((a, b) => a - b)[Math.max(0, Math.ceil(list.length * 0.95) - 1)] ?? Infinity;
    // Budgets: generate-sql of the 100-table model 1 s (003 SC-001, measured there in the browser);
    // a save within 2 s, so autosave's 3 s idle plus the save stays within 004 SC-004's 5 s;
    // sign-in within 2 s (004's interactive budget for opening a project, SC-005).
    const budgets = { signIn: 2000, save: 2000, generate: 1000 };
    const results = Object.entries(budgets).map(([name, budget]) => [
      name,
      p95(timings[name]),
      budget,
    ]);
    check(
      "B3",
      results.every(([, value, budget]) => value <= budget),
      "sign-in, save and generate-sql keep their budgets during the burst (p95)",
      results.map(([name, value, budget]) => `${name} ${value} ms (≤ ${budget})`).join(", "),
    );
  } catch (error) {
    record("B", "FAIL", "the burst", String(error.message ?? error));
  }
}

scanStoredOutput();

// ---- Report ------------------------------------------------------------------------------------

const lines = rows.map(
  (r) =>
    `${r.outcome.padEnd(8)} ${r.id.padEnd(10)} ${r.description}${r.detail ? ` — ${r.detail}` : ""}`,
);
const output = [
  `Sandbox containment against the running stack (${BASE})`,
  ...lines,
  `Result: ${failed ? "FAIL" : "PASS"}`,
].join("\n");
console.log(output);
writeFileSync(`${REPO_ROOT}verify-sandbox-result.txt`, `${output}\n`);
process.exit(failed ? 1 : 0);
