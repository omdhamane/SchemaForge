/**
 * Pass-through to the schema engine (T031; FR-042, FR-044, FR-045, Constitution II.4).
 *
 * The gateway forwards raw bytes, adds the service credential and correlation ID, and returns the
 * engine's answer unchanged. It never parses the model.
 */
import { writeFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.js";
import {
  TOKEN_A,
  TOKEN_B,
  identityFile,
  startStubEngine,
  type StubEngine,
} from "./support/stubEngine.js";

const MAX = 10 * 1024 * 1024;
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

const post = (path: string, body: string | Buffer, headers: Record<string, string> = {}) =>
  gateway.inject({
    method: "POST",
    url: path,
    payload: body,
    headers: { "content-type": "application/json", ...headers },
  });

describe.each(["/api/v1/validate", "/api/v1/generate-sql"])("POST %s", (path) => {
  it("forwards the raw body unchanged with the credential and correlation ID", async () => {
    const body = Buffer.from('{ "formatVersion" : 1,\n  "x": "café" }  ', "utf8");
    await post(path, body, { "x-request-id": "corr-1" });
    expect(engine.requests).toHaveLength(1);
    const [request] = engine.requests;
    expect(request!.method).toBe("POST");
    expect(request!.path).toBe(path);
    expect(request!.body.equals(body)).toBe(true);
    expect(request!.headers.authorization).toBe(`Bearer ${TOKEN_A}`);
    expect(request!.headers["x-request-id"]).toBe("corr-1");
    expect(request!.headers["content-type"]).toMatch(/^application\/json/);
  });

  it("forwards invalid JSON instead of judging it (no business logic)", async () => {
    engine.replies = [{ status: 422, body: '{"code":"DOCUMENT_REFUSED"}' }];
    const response = await post(path, "{ not json");
    expect(engine.requests[0]!.body.toString()).toBe("{ not json");
    expect(response.statusCode).toBe(422);
  });

  it.each([200, 413, 422])("returns the engine's %i response byte for byte", async (status) => {
    const payload = `{"status":${status},"note":"engine bytes é"}`;
    engine.replies = [{ status, body: payload }];
    const response = await post(path, "{}", { "x-request-id": "corr-2" });
    expect(response.statusCode).toBe(status);
    expect(response.rawPayload.equals(Buffer.from(payload, "utf8"))).toBe(true);
    expect(response.headers["content-type"]).toMatch(/^application\/json/);
    expect(response.headers["x-request-id"]).toBe("corr-2");
  });

  it("answers 415 for a non-JSON content type without calling the engine", async () => {
    const response = await gateway.inject({
      method: "POST",
      url: path,
      payload: "hello",
      headers: { "content-type": "text/plain", "x-request-id": "corr-415" },
    });
    expect(response.statusCode).toBe(415);
    expect(response.json()).toEqual({
      code: "UNSUPPORTED_MEDIA_TYPE",
      message: "Send the model as application/json.",
      correlationId: "corr-415",
    });
    expect(engine.requests).toHaveLength(0);
  });

  it("answers 413 for a body over 10 MB without calling the engine", async () => {
    const response = await post(path, Buffer.alloc(MAX + 1, 0x20), { "x-request-id": "big" });
    expect(response.statusCode).toBe(413);
    expect(response.json()).toEqual({
      code: "DOCUMENT_TOO_LARGE",
      message: "The file is larger than 10 MB.",
      correlationId: "big",
    });
    expect(engine.requests).toHaveLength(0);
  });

  it("forwards a body of exactly 10 MB", async () => {
    const response = await post(path, Buffer.alloc(MAX, 0x20));
    expect(response.statusCode).toBe(200);
    expect(engine.requests[0]!.body.length).toBe(MAX);
  });

  it("re-reads the credential once after a 401 and retries once", async () => {
    // The engine restarted and wrote a new token; the gateway still holds the old one.
    await post(path, "{}"); // caches TOKEN_A
    writeFileSync(tokenPath, TOKEN_B);
    engine.replies = [{ status: 401 }, { status: 200, body: '{"ok":true}' }];
    const response = await post(path, "{}");
    expect(response.statusCode).toBe(200);
    const auth = engine.requests.slice(1).map((r) => r.headers.authorization);
    expect(auth).toEqual([`Bearer ${TOKEN_A}`, `Bearer ${TOKEN_B}`]);
  });
});

describe("correlation IDs", () => {
  it("generates a UUID when the incoming ID is missing or invalid", async () => {
    const variants: Record<string, string>[] = [
      {},
      { "x-request-id": "has space" },
      { "x-request-id": "x".repeat(65) },
    ];
    for (const headers of variants) {
      const response = await post("/api/v1/validate", "{}", headers);
      const id = response.headers["x-request-id"] as string;
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(engine.requests.at(-1)!.headers["x-request-id"]).toBe(id);
    }
  });

  it("answers unknown paths with a 404 envelope", async () => {
    const response = await gateway.inject({
      method: "GET",
      url: "/api/v1/nope",
      headers: { "x-request-id": "corr-404" },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      code: "NOT_FOUND",
      message: "Not found.",
      correlationId: "corr-404",
    });
  });
});
