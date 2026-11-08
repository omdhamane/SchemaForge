#!/usr/bin/env node
/**
 * Starts the schema engine for the @services e2e run and lets a test stop and restart it
 * (US3, T067). Control endpoint on 127.0.0.1 only:
 *   POST /stop    stops the engine and waits until its port is closed
 *   POST /start   starts it again (it writes a new service credential) and waits until ready
 *
 * The engine runs from the project's virtual environment directly (not through `uv run`), so
 * stopping the child really ends the server process on every platform.
 * Env: SF_ENGINE_PORT, SF_ENGINE_CONTROL_PORT, SF_IDENTITY_FILE.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ENGINE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../../services/schema-engine",
);
const PYTHON = [
  join(ENGINE_DIR, ".venv/Scripts/python.exe"),
  join(ENGINE_DIR, ".venv/bin/python"),
].find(existsSync);
const PORT = Number(process.env.SF_ENGINE_PORT ?? 8288);
const CONTROL_PORT = Number(process.env.SF_ENGINE_CONTROL_PORT ?? 8289);

if (!PYTHON) {
  console.error(`No virtual environment in ${ENGINE_DIR}; run "uv sync" there first.`);
  process.exit(1);
}

let child = null;

async function healthy() {
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/health/ready`);
    return response.status === 200;
  } catch {
    return false;
  }
}

async function waitFor(predicate, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

async function start() {
  if (child) return true;
  child = spawn(
    PYTHON,
    [
      "-m",
      "uvicorn",
      "schema_engine.api.app:create_app",
      "--factory",
      "--host",
      "127.0.0.1",
      "--port",
      String(PORT),
    ],
    { cwd: ENGINE_DIR, stdio: "inherit", env: process.env },
  );
  child.on("exit", () => {
    child = null;
  });
  return waitFor(healthy);
}

async function stop() {
  if (!child) return true;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  await exited;
  return waitFor(async () => !(await healthy()));
}

createServer(async (request, response) => {
  const ok =
    request.method === "POST" && request.url === "/stop"
      ? await stop()
      : request.method === "POST" && request.url === "/start"
        ? await start()
        : null;
  response.writeHead(ok === null ? 404 : ok ? 200 : 500).end();
}).listen(CONTROL_PORT, "127.0.0.1");

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    child?.kill();
    process.exit(0);
  });
}

if (!(await start())) {
  console.error("The schema engine did not become ready.");
  process.exit(1);
}
