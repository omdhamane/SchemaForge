/** Health endpoints (T033; FR-053, Constitution VII.1). */
import { rmSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.js";
import { TOKEN_A, identityFile, startStubEngine, type StubEngine } from "./support/stubEngine.js";

let engine: StubEngine;
let tokenPath: string;
let gateway: FastifyInstance;

beforeEach(async () => {
  engine = await startStubEngine();
  tokenPath = identityFile(TOKEN_A);
  gateway = buildServer({ engineUrl: engine.url, identityFile: tokenPath, logLevel: "silent" });
});

afterEach(async () => {
  await gateway.close();
  await engine.close();
});

describe("/health/live", () => {
  it("identifies the gateway", async () => {
    const response = await gateway.inject({ method: "GET", url: "/health/live" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", service: "schemaforge-api-gateway" });
  });
});

describe("/health/ready", () => {
  it("is ready when the credential is readable and the engine is ready", async () => {
    const response = await gateway.inject({ method: "GET", url: "/health/ready" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", service: "schemaforge-api-gateway" });
  });

  it("is not ready when the engine reports not ready", async () => {
    engine.readyStatus = 503;
    const response = await gateway.inject({ method: "GET", url: "/health/ready" });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: "unavailable", service: "schemaforge-api-gateway" });
  });

  it("is not ready when the engine is unreachable", async () => {
    await engine.close();
    const response = await gateway.inject({ method: "GET", url: "/health/ready" });
    expect(response.statusCode).toBe(503);
  });

  it("is not ready when the credential file is missing", async () => {
    rmSync(tokenPath);
    const response = await gateway.inject({ method: "GET", url: "/health/ready" });
    expect(response.statusCode).toBe(503);
  });

  it("gives up on a slow engine after 1 second", async () => {
    const slow = buildServer({
      engineUrl: "http://10.255.255.1:9", // non-routable: the connection never completes
      identityFile: tokenPath,
      logLevel: "silent",
    });
    const started = Date.now();
    const response = await slow.inject({ method: "GET", url: "/health/ready" });
    expect(response.statusCode).toBe(503);
    expect(Date.now() - started).toBeLessThan(2500);
    await slow.close();
  });
});
