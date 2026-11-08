/** Request logs (T034; FR-054, Constitution VII.2). */
import { Writable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.js";
import { TOKEN_A, identityFile, startStubEngine, type StubEngine } from "./support/stubEngine.js";

let engine: StubEngine;
let gateway: FastifyInstance;
let lines: Record<string, unknown>[];

beforeEach(async () => {
  engine = await startStubEngine();
  lines = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      for (const line of chunk.toString("utf8").split("\n").filter(Boolean)) {
        lines.push(JSON.parse(line) as Record<string, unknown>);
      }
      done();
    },
  });
  gateway = buildServer({
    engineUrl: engine.url,
    identityFile: identityFile(TOKEN_A),
    logLevel: "info",
    logStream: stream,
  });
});

afterEach(async () => {
  await gateway.close();
  await engine.close();
});

describe("request log", () => {
  it("writes one JSON line per request with the agreed fields and nothing sensitive", async () => {
    const marker = "MODEL-MARKER-7f3a9c";
    const body = JSON.stringify({ formatVersion: 1, schema: { tables: [{ name: marker }] } });
    await gateway.inject({
      method: "POST",
      url: "/api/v1/generate-sql?debug=QUERY-SECRET",
      payload: body,
      headers: {
        "content-type": "application/json",
        "x-request-id": "corr-log",
        cookie: "session=COOKIE-SECRET",
      },
    });

    const requestLines = lines.filter((l) => l.msg === "request");
    expect(requestLines).toHaveLength(1);
    const [line] = requestLines;
    expect(line).toMatchObject({
      level: "info",
      service: "schemaforge-api-gateway",
      correlationId: "corr-log",
      method: "POST",
      path: "/api/v1/generate-sql",
      status: 200,
      bodyBytes: Buffer.byteLength(body),
    });
    expect(typeof line!.durationMs).toBe("number");
    expect(typeof line!.time).toBe("string");

    const everything = JSON.stringify(lines);
    for (const secret of [marker, "QUERY-SECRET", "COOKIE-SECRET", TOKEN_A, "authorization"]) {
      expect(everything).not.toContain(secret);
    }
  });
});
