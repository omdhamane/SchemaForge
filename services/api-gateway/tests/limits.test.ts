/**
 * Failure handling and limits (T063; FR-043, FR-005). Every failure is an envelope with the
 * request's correlation ID, so the editor can show "temporarily unavailable".
 */
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer, type GatewayOptions } from "../src/server.js";
import { TOKEN_A, identityFile, startStubEngine, type StubEngine } from "./support/stubEngine.js";

let engine: StubEngine;
let gateway: FastifyInstance | null = null;

const make = (options: Partial<GatewayOptions> = {}) => {
  gateway = buildServer({
    engineUrl: engine.url,
    identityFile: identityFile(TOKEN_A),
    logLevel: "silent",
    ...options,
  });
  return gateway;
};

const post = (app: FastifyInstance, id: string, remoteAddress = "127.0.0.1") =>
  app.inject({
    method: "POST",
    url: "/api/v1/generate-sql",
    payload: "{}",
    remoteAddress,
    headers: { "content-type": "application/json", "x-request-id": id },
  });

beforeEach(async () => {
  engine = await startStubEngine();
});

afterEach(async () => {
  await gateway?.close();
  gateway = null;
  await engine.close();
});

describe("engine failures", () => {
  it("connection refused → 503 ENGINE_UNAVAILABLE", async () => {
    const app = make({ engineUrl: "http://127.0.0.1:9" });
    const response = await post(app, "down-1");
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      code: "ENGINE_UNAVAILABLE",
      message: "SQL export is temporarily unavailable.",
      correlationId: "down-1",
    });
  });

  it.each([500, 502, 503])("engine %i → 503", async (status) => {
    engine.replies = [{ status, body: '{"code":"INTERNAL_ERROR"}' }];
    const response = await post(make(), "five");
    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe("ENGINE_UNAVAILABLE");
  });

  it("401 twice (credential still wrong after re-reading) → 503", async () => {
    engine.replies = [{ status: 401 }];
    const response = await post(make(), "auth-1");
    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe("ENGINE_UNAVAILABLE");
    expect(engine.requests).toHaveLength(2);
  });

  it("a slow engine → 504 ENGINE_TIMEOUT after the configured time", async () => {
    engine.replies = [{ status: 200, body: "{}", delayMs: 1000 }];
    const app = make({ engineTimeoutMs: 200 });
    const started = Date.now();
    const response = await post(app, "slow-1");
    expect(response.statusCode).toBe(504);
    expect(response.json()).toEqual({
      code: "ENGINE_TIMEOUT",
      message: "SQL export is temporarily unavailable.",
      correlationId: "slow-1",
    });
    expect(Date.now() - started).toBeLessThan(900);
  });

  it("defaults to a 5 second engine timeout", () => {
    expect(make().engineTimeoutMs).toBe(5000);
  });
});

describe("rate limit", () => {
  it("answers 429 RATE_LIMITED with Retry-After past the per-client limit", async () => {
    const app = make({ rateLimitPerMinute: 3 });
    for (let i = 0; i < 3; i++) expect((await post(app, `ok-${i}`)).statusCode).toBe(200);
    const limited = await post(app, "limited");
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toEqual({
      code: "RATE_LIMITED",
      message: "Too many requests. Try again shortly.",
      correlationId: "limited",
    });
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    expect(engine.requests).toHaveLength(3);
  });

  it("counts each client address separately", async () => {
    const app = make({ rateLimitPerMinute: 1 });
    expect((await post(app, "a", "10.0.0.1")).statusCode).toBe(200);
    expect((await post(app, "b", "10.0.0.2")).statusCode).toBe(200);
    expect((await post(app, "c", "10.0.0.1")).statusCode).toBe(429);
  });

  it("does not limit health checks", async () => {
    const app = make({ rateLimitPerMinute: 1 });
    for (let i = 0; i < 5; i++) {
      expect((await app.inject({ method: "GET", url: "/health/live" })).statusCode).toBe(200);
    }
  });

  it("defaults to 60 requests per minute", () => {
    expect(make().rateLimitPerMinute).toBe(60);
  });
});
