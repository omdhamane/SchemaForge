#!/usr/bin/env node
/**
 * Cross-user isolation suite (feature 004, T052/T090; specs/004-identity-projects/contracts/
 * compose-stack.md §4; US5, SC-002). Runs against the running stack through the web container,
 * exactly as the editor does.
 *
 * 1. Signs up two fresh accounts, A and B.
 * 2. A creates a project and saves two revisions.
 * 3. B calls every projects operation with A's project ID (and with a random and a malformed ID).
 *
 * 4. A runs the project in the sandbox (feature 005, T054); B calls the sandbox operations with
 *    A's project and run (specs/005-sql-sandbox/contracts/api.md).
 *
 * 4b. Feature 018: A starts a SQL Worksheet session; B calls every worksheet operation with A's
 *    project and session (404 WORKSHEET_SESSION_NOT_FOUND, identical to a random ID's).
 *
 * 5. Feature 015: B deletes A's project (before and while A has a run) and reads the overview;
 *    finally A deletes the project, which removes it with its revisions and runs.
 *
 * Pass: every answer to B is 404 PROJECT_NOT_FOUND (or RUN_NOT_FOUND for a run), identical to the
 * random-ID answer apart from correlationId, and A's project and run are unchanged. An operation
 * the stack doesn't serve yet is reported as PENDING, never as a pass, so the suite fails until
 * every operation exists.
 *
 * Usage (stack running): node infra/compose/verify-isolation.mjs
 * Writes the table to verify-isolation-result.txt (git-ignored).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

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
const MODEL = readFileSync(
  `${REPO_ROOT}packages/contracts/fixtures/canonical-schema/v1/valid/minimal.json`,
  "utf8",
);
const PASSWORD = "isolation suite passphrase";

async function call(method, path, { token, body, raw } = {}) {
  const headers = { origin: BASE };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined || raw !== undefined) headers["content-type"] = "application/json";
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
    // Not JSON (e.g. a document body).
  }
  return { status: response.status, json, text };
}

async function signUp(label) {
  const email = `isolation-${label}-${crypto.randomUUID()}@example.com`;
  const response = await call("POST", "/api/v1/auth/sign-up", {
    body: { email, password: PASSWORD },
  });
  if (response.status !== 201) {
    throw new Error(`sign-up of ${label} failed: ${response.status} ${response.text}`);
  }
  return response.json.accessToken;
}

/** Body without correlationId, for comparing refusals. */
const shape = (response) => {
  const { correlationId: _ignored, ...rest } = response.json ?? {};
  return JSON.stringify({ status: response.status, ...rest });
};

const rows = [];
let failed = false;
let pending = false;
const record = (operation, outcome, detail) => {
  rows.push({ operation, outcome, detail });
  if (outcome === "FAIL") failed = true;
  if (outcome === "PENDING") pending = true;
};

const tokenA = await signUp("a");
const tokenB = await signUp("b");
record("sign up two accounts", "PASS", "A and B signed in");

// A creates a project and saves two revisions.
const created = await call(
  "POST",
  `/api/v1/projects?name=${encodeURIComponent("Isolation check")}&kind=create`,
  { token: tokenA, raw: MODEL },
);
const projectA = created.status === 201 ? created.json?.id : null;

const randomId = crypto.randomUUID();
const operations = [
  ["get", "GET", (id) => `/api/v1/projects/${id}`],
  ["rename", "PATCH", (id) => `/api/v1/projects/${id}`, { body: { name: "Taken over" } }],
  ["archive", "PATCH", (id) => `/api/v1/projects/${id}`, { body: { archived: true } }],
  ["duplicate", "POST", (id) => `/api/v1/projects/${id}/duplicate`, { body: {} }],
  // Feature 015: the permanent delete (the gateway also asks the orchestrator, owner-scoped).
  ["delete", "DELETE", (id) => `/api/v1/projects/${id}`],
  ["list revisions", "GET", (id) => `/api/v1/projects/${id}/revisions`],
  ["get document", "GET", (id) => `/api/v1/projects/${id}/revisions/1/document`],
  [
    "save",
    "POST",
    (id) => `/api/v1/projects/${id}/revisions?baseRevision=1&kind=manual`,
    { raw: MODEL },
  ],
  [
    "restore",
    "POST",
    (id) => `/api/v1/projects/${id}/revisions/1/restore`,
    { body: { baseRevision: 1 } },
  ],
];

if (!projectA) {
  for (const [name] of operations) {
    record(
      name,
      "PENDING",
      `the stack can't create projects yet (create answered ${created.status})`,
    );
  }
} else {
  // A second revision (an autosave of the same model would be "unchanged", so save it as manual
  // after the first one exists; the content check is the project service's business).
  await call("POST", `/api/v1/projects/${projectA}/revisions?baseRevision=1&kind=manual`, {
    token: tokenA,
    raw: MODEL,
  });
  const before = await call("GET", `/api/v1/projects/${projectA}`, { token: tokenA });
  for (const [name, method, path, options = {}] of operations) {
    const asB = await call(method, path(projectA), { token: tokenB, ...options });
    const random = await call(method, path(randomId), { token: tokenB, ...options });
    const malformed = await call(method, path("not-a-uuid"), { token: tokenB, ...options });
    if (asB.status === 404 && asB.json?.code === "NOT_FOUND") {
      record(name, "PENDING", "the operation isn't served yet (generic 404)");
      continue;
    }
    const ok =
      asB.status === 404 &&
      asB.json?.code === "PROJECT_NOT_FOUND" &&
      shape(asB) === shape(random) &&
      shape(asB) === shape(malformed);
    record(name, ok ? "PASS" : "FAIL", `${asB.status} ${asB.json?.code ?? ""}`);
  }
  const after = await call("GET", `/api/v1/projects/${projectA}`, { token: tokenA });
  record(
    "A's project unchanged",
    JSON.stringify(after.json) === JSON.stringify(before.json) ? "PASS" : "FAIL",
    after.json ? `${after.json.name}, revision ${after.json.latestRevision}` : String(after.status),
  );
  // Feature 005 (T054): the sandbox operations, for B against A's project and run.
  const queued = await call("POST", `/api/v1/projects/${projectA}/sandbox-runs`, {
    token: tokenA,
    body: {},
  });
  const runA = queued.status === 202 ? queued.json?.id : null;
  if (!runA) {
    record(
      "sandbox operations",
      "PENDING",
      `A's run wasn't queued (${queued.status} ${queued.json?.code ?? ""})`,
    );
  } else {
    const runBefore = await call("GET", `/api/v1/projects/${projectA}/sandbox-runs/${runA}`, {
      token: tokenA,
    });
    const projectOps = [
      [
        "sandbox: request a run",
        "POST",
        (id) => `/api/v1/projects/${id}/sandbox-runs`,
        { body: {} },
      ],
      ["sandbox: list runs", "GET", (id) => `/api/v1/projects/${id}/sandbox-runs`],
    ];
    for (const [name, method, path, options = {}] of projectOps) {
      const asB = await call(method, path(projectA), { token: tokenB, ...options });
      const random = await call(method, path(randomId), { token: tokenB, ...options });
      const malformed = await call(method, path("not-a-uuid"), { token: tokenB, ...options });
      const ok =
        asB.status === 404 &&
        asB.json?.code === "PROJECT_NOT_FOUND" &&
        shape(asB) === shape(random) &&
        shape(asB) === shape(malformed);
      record(name, ok ? "PASS" : "FAIL", `${asB.status} ${asB.json?.code ?? ""}`);
    }
    const runOps = [
      ["sandbox: get a run", "GET", (run) => `/api/v1/projects/${projectA}/sandbox-runs/${run}`],
      [
        "sandbox: get its script",
        "GET",
        (run) => `/api/v1/projects/${projectA}/sandbox-runs/${run}/script`,
      ],
    ];
    for (const [name, method, path] of runOps) {
      const asB = await call(method, path(runA), { token: tokenB });
      const random = await call(method, path(crypto.randomUUID()), { token: tokenB });
      const malformed = await call(method, path("not-a-uuid"), { token: tokenB });
      const ok =
        asB.status === 404 &&
        asB.json?.code === "RUN_NOT_FOUND" &&
        shape(asB) === shape(random) &&
        shape(asB) === shape(malformed);
      record(name, ok ? "PASS" : "FAIL", `${asB.status} ${asB.json?.code ?? ""}`);
    }
    const cancelPath = (run) => `/api/v1/projects/${projectA}/sandbox-runs/${run}/cancel`;
    const cancel = await call("POST", cancelPath(runA), { token: tokenB });
    const cancelRandom = await call("POST", cancelPath(crypto.randomUUID()), { token: tokenB });
    const cancelMalformed = await call("POST", cancelPath("not-a-uuid"), { token: tokenB });
    record(
      "sandbox: cancel a run",
      cancel.status === 404 &&
        cancel.json?.code === "RUN_NOT_FOUND" &&
        shape(cancel) === shape(cancelRandom) &&
        shape(cancel) === shape(cancelMalformed)
        ? "PASS"
        : "FAIL",
      `${cancel.status} ${cancel.json?.code ?? ""}`,
    );
    // Feature 015: B's delete while A has a run: the gateway's sandbox cleanup runs with B's token
    // and must leave A's run alone.
    const deleteB = await call("DELETE", `/api/v1/projects/${projectA}`, { token: tokenB });
    record(
      "delete while A has a run",
      deleteB.status === 404 && deleteB.json?.code === "PROJECT_NOT_FOUND" ? "PASS" : "FAIL",
      `${deleteB.status} ${deleteB.json?.code ?? ""}`,
    );
    const runAfter = await call("GET", `/api/v1/projects/${projectA}/sandbox-runs/${runA}`, {
      token: tokenA,
    });
    // The worker may have moved the run on meanwhile; B's calls must not have changed who owns it.
    record(
      "A's run is still A's",
      runAfter.status === 200 &&
        runAfter.json?.id === runBefore.json?.id &&
        runAfter.json?.projectId === projectA
        ? "PASS"
        : "FAIL",
      `${runAfter.status} ${runAfter.json?.status ?? ""}`,
    );
    const listedB = await call("GET", `/api/v1/projects/${projectA}/sandbox-runs`, {
      token: tokenB,
    });
    record(
      "B queued nothing on A's project",
      listedB.status === 404 &&
        (await call("GET", `/api/v1/projects/${projectA}/sandbox-runs`, { token: tokenA })).json
          ?.runs?.length === 1
        ? "PASS"
        : "FAIL",
      String(listedB.status),
    );
  }

  // Feature 018 (ADR-0018): A's SQL Worksheet session, for B. Every answer is the unknown-ID
  // answer, and B's query never reaches A's database.
  const worksheet = await call("POST", `/api/v1/projects/${projectA}/worksheet-sessions`, {
    token: tokenA,
    body: {},
  });
  const sessionA = worksheet.status === 201 ? worksheet.json?.id : null;
  if (!sessionA) {
    record(
      "worksheet operations",
      "PENDING",
      `A's worksheet session didn't start (${worksheet.status} ${worksheet.json?.code ?? ""})`,
    );
  } else {
    const startB = await call("POST", `/api/v1/projects/${projectA}/worksheet-sessions`, {
      token: tokenB,
      body: {},
    });
    const startRandom = await call("POST", `/api/v1/projects/${randomId}/worksheet-sessions`, {
      token: tokenB,
      body: {},
    });
    record(
      "worksheet: start on A's project",
      startB.status === 404 &&
        startB.json?.code === "PROJECT_NOT_FOUND" &&
        shape(startB) === shape(startRandom)
        ? "PASS"
        : "FAIL",
      `${startB.status} ${startB.json?.code ?? ""}`,
    );
    const ws = (session) => `/api/v1/projects/${projectA}/worksheet-sessions/${session}`;
    const query = { queryId: crypto.randomUUID(), sql: "SELECT 1" };
    const sessionOps = [
      ["worksheet: get a session", "GET", (s) => ws(s)],
      ["worksheet: run a query", "POST", (s) => `${ws(s)}/queries`, { body: query }],
      ["worksheet: cancel a query", "DELETE", (s) => `${ws(s)}/queries/${crypto.randomUUID()}`],
      ["worksheet: end a session", "DELETE", (s) => ws(s)],
    ];
    for (const [name, method, path, options = {}] of sessionOps) {
      const asB = await call(method, path(sessionA), { token: tokenB, ...options });
      const random = await call(method, path(crypto.randomUUID()), { token: tokenB, ...options });
      const malformed = await call(method, path("not-a-uuid"), { token: tokenB, ...options });
      const ok =
        asB.status === 404 &&
        asB.json?.code === "WORKSHEET_SESSION_NOT_FOUND" &&
        shape(asB) === shape(random) &&
        shape(asB) === shape(malformed);
      record(name, ok ? "PASS" : "FAIL", `${asB.status} ${asB.json?.code ?? ""}`);
    }
    const stillA = await call("GET", ws(sessionA), { token: tokenA });
    record(
      "A's worksheet session is still ready",
      stillA.status === 200 && stillA.json?.status === "ready" ? "PASS" : "FAIL",
      `${stillA.status} ${stillA.json?.status ?? ""}`,
    );
    await call("DELETE", ws(sessionA), { token: tokenA });
  }

  const listB = await call("GET", "/api/v1/projects", { token: tokenB });
  record(
    "B's project list doesn't contain it",
    listB.status === 200 && !(listB.json?.projects ?? []).some((p) => p.id === projectA)
      ? "PASS"
      : "FAIL",
    String(listB.status),
  );
  // Feature 015: the Manage schemas overview.
  const overviewB = await call("GET", "/api/v1/projects/overview", { token: tokenB });
  record(
    "B's overview doesn't contain it",
    overviewB.status === 200 && !(overviewB.json?.projects ?? []).some((p) => p.id === projectA)
      ? "PASS"
      : "FAIL",
    String(overviewB.status),
  );
  // Feature 015: A deletes the project for good; afterwards it is unknown to A as well.
  const deleteA = await call("DELETE", `/api/v1/projects/${projectA}`, { token: tokenA });
  const gone = await call("GET", `/api/v1/projects/${projectA}`, { token: tokenA });
  const document = await call("GET", `/api/v1/projects/${projectA}/revisions/1/document`, {
    token: tokenA,
  });
  record(
    "A deletes it: project and revisions gone",
    deleteA.status === 204 && gone.status === 404 && document.status === 404 ? "PASS" : "FAIL",
    `${deleteA.status}, then ${gone.status} / ${document.status}`,
  );
}

// Without a token nothing about projects is answered.
const anonymous = await call("GET", "/api/v1/projects");
record(
  "no token → 401 NOT_SIGNED_IN",
  anonymous.status === 401 && anonymous.json?.code === "NOT_SIGNED_IN" ? "PASS" : "FAIL",
  `${anonymous.status} ${anonymous.json?.code ?? ""}`,
);

const lines = rows.map((r) => `${r.outcome.padEnd(8)} ${r.operation.padEnd(36)} ${r.detail}`);
const deferred = rows.filter((r) => r.outcome === "DEFERRED").length;
const summary = failed
  ? "FAIL"
  : pending
    ? "PENDING (incomplete, counts as a failure)"
    : deferred
      ? `PASS (${deferred} operation of a later phase deferred)`
      : "PASS";
const output = [`Cross-user isolation against ${BASE}`, ...lines, `Result: ${summary}`].join("\n");
console.log(output);
writeFileSync(`${REPO_ROOT}verify-isolation-result.txt`, `${output}\n`);
process.exit(failed || pending ? 1 : 0);
