/**
 * T014, T037 (feature 007; FR-050, FR-054, FR-055, FR-057, Constitution II.4): the SQL import
 * route forwards the raw script unchanged as `text/plain` with the credential and correlation ID,
 * refuses bodies over 1 MiB without calling the engine, and answers 415, 503 and 504 itself.
 */
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IMPORT_SQL_ROUTE, MAX_SQL_BYTES, buildServer } from "../src/server.js";
import { TOKEN_A, identityFile, startStubEngine, type StubEngine } from "./support/stubEngine.js";

let engine: StubEngine;
let gateway: FastifyInstance;

beforeEach(async () => {
  engine = await startStubEngine();
  gateway = buildServer({
    engineUrl: engine.url,
    identityFile: identityFile(TOKEN_A),
    logLevel: "silent",
    engineTimeoutMs: 300,
  });
});

afterEach(async () => {
  await gateway.close();
  await engine.close();
});

const post = (body: string | Buffer, contentType = "text/plain; charset=utf-8") =>
  gateway.inject({
    method: "POST",
    url: IMPORT_SQL_ROUTE,
    payload: body,
    headers: { "content-type": contentType, "x-request-id": "corr-7" },
  });

describe("POST /api/v1/import-sql", () => {
  it("forwards the raw script unchanged, as text/plain, with credential and correlation ID", async () => {
    const script = Buffer.from("CREATE TABLE café (id int);\r\n-- ; not a split\n", "utf8");
    engine.replies = [{ status: 200, body: '{"document":{},"summary":{},"report":[]}' }];
    const response = await post(script);
    expect(response.statusCode).toBe(200);
    const [request] = engine.requests;
    expect(request!.path).toBe(IMPORT_SQL_ROUTE);
    expect(request!.body.equals(script)).toBe(true);
    expect(request!.headers["content-type"]).toMatch(/^text\/plain/);
    expect(request!.headers.authorization).toBe(`Bearer ${TOKEN_A}`);
    expect(request!.headers["x-request-id"]).toBe("corr-7");
  });

  it("forwards an allowlisted dialect and refuses any other without the engine (feature 012)", async () => {
    engine.replies = [{ status: 200, body: '{"document":{},"summary":{},"report":[]}' }];
    const chosen = await gateway.inject({
      method: "POST",
      url: `${IMPORT_SQL_ROUTE}?dialect=sqlserver&x=1`,
      payload: "CREATE TABLE [a] ([id] int)",
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
    expect(chosen.statusCode).toBe(200);
    expect(engine.requests[0]!.path).toBe(`${IMPORT_SQL_ROUTE}?dialect=sqlserver`);
    for (const url of [
      `${IMPORT_SQL_ROUTE}?dialect=oracle`,
      `${IMPORT_SQL_ROUTE}?dialect=a&dialect=b`,
    ]) {
      const refused = await gateway.inject({
        method: "POST",
        url,
        payload: "CREATE TABLE a (id int)",
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
      expect(refused.statusCode).toBe(422);
      expect(refused.json().code).toBe("SQL_REFUSED");
    }
    expect(engine.requests).toHaveLength(1);
  });

  it("refuses more than 1 MiB without contacting the engine", async () => {
    const response = await post(Buffer.alloc(MAX_SQL_BYTES + 1, 0x2d));
    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ code: "REQUEST_TOO_LARGE", correlationId: "corr-7" });
    expect(response.json().message).toContain("1 MB");
    expect(engine.requests).toHaveLength(0);
  });

  it("accepts exactly 1 MiB", async () => {
    engine.replies = [{ status: 200, body: "{}" }];
    const response = await post(Buffer.alloc(MAX_SQL_BYTES, 0x2d));
    expect(response.statusCode).toBe(200);
  });

  it("answers 415 for another content type", async () => {
    const response = await post("{}", "application/json");
    expect(response.statusCode).toBe(415);
    expect(response.json().code).toBe("UNSUPPORTED_MEDIA_TYPE");
    expect(engine.requests).toHaveLength(0);
  });

  it("passes the engine's 422 and 504 through unchanged", async () => {
    engine.replies = [
      { status: 422, body: '{"code":"SQL_REFUSED"}' },
      { status: 504, body: '{"code":"IMPORT_TIMEOUT"}' },
    ];
    expect((await post("x")).json().code).toBe("SQL_REFUSED");
    const timeout = await post("x");
    expect(timeout.statusCode).toBe(504);
    expect(timeout.json().code).toBe("IMPORT_TIMEOUT");
  });

  it("answers 503 when the engine can't serve, 504 when it doesn't answer in time", async () => {
    engine.replies = [{ status: 500, body: "{}" }];
    const unavailable = await post("x");
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json().code).toBe("ENGINE_UNAVAILABLE");
    engine.replies = [{ status: 200, body: "{}", delayMs: 1000 }];
    const slow = await post("x");
    expect(slow.statusCode).toBe(504);
    expect(slow.json().code).toBe("ENGINE_TIMEOUT");
  });

  it("doesn't make validate or generate-sql accept text/plain", async () => {
    const response = await gateway.inject({
      method: "POST",
      url: "/api/v1/validate",
      payload: "{}",
      headers: { "content-type": "text/plain" },
    });
    expect(response.statusCode).toBe(415);
  });
});
