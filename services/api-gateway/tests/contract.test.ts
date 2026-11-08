/**
 * Gateway responses match packages/contracts/openapi/schema-engine.v1.yaml (T069; FR-040,
 * Constitution V.4): status codes the document lists for the operation, the X-Request-ID header,
 * and bodies valid against the documented schema.
 */
import { fileURLToPath } from "node:url";
import SwaggerParser from "@apidevtools/swagger-parser";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildServer, type GatewayOptions } from "../src/server.js";
import { TOKEN_A, identityFile, startStubEngine, type StubEngine } from "./support/stubEngine.js";

const OPENAPI = fileURLToPath(
  new URL("../../../packages/contracts/openapi/schema-engine.v1.yaml", import.meta.url),
);

interface Operation {
  responses: Record<
    string,
    { headers?: Record<string, unknown>; content?: Record<string, { schema: object }> }
  >;
}

let paths: Record<string, { post: Operation }>;
const ajv = new Ajv2020({ strict: false, allErrors: true, discriminator: true });

beforeAll(async () => {
  const api = (await SwaggerParser.dereference(OPENAPI)) as unknown as {
    paths: Record<string, { post: Operation }>;
  };
  paths = api.paths;
});

function expectContract(path: string, response: LightMyRequestResponse): void {
  const documented = paths[path]?.post.responses[String(response.statusCode)];
  expect(documented, `${path} does not document status ${response.statusCode}`).toBeDefined();
  if (documented?.headers?.["X-Request-ID"]) {
    expect(response.headers["x-request-id"]).toBeTruthy();
  }
  const schema = documented?.content?.["application/json"]?.schema;
  expect(schema, `${path} ${response.statusCode} has no JSON schema`).toBeDefined();
  expect(response.headers["content-type"]).toMatch(/^application\/json/);
  const validate = ajv.compile(schema as object);
  const valid = validate(response.json());
  expect(valid, JSON.stringify(validate.errors)).toBe(true);
}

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

const post = (
  app: FastifyInstance,
  path: string,
  payload: string | Buffer,
  type = "application/json",
) => app.inject({ method: "POST", url: path, payload, headers: { "content-type": type } });

beforeEach(async () => {
  engine = await startStubEngine();
});

afterEach(async () => {
  await gateway?.close();
  gateway = null;
  await engine.close();
});

const ENGINE_REPLIES = {
  "/api/v1/generate-sql": {
    status: 200,
    body: JSON.stringify({ sql: "BEGIN;\nCOMMIT;\n", warnings: [] }),
  },
  "/api/v1/validate": {
    status: 200,
    body: JSON.stringify({ issues: [], summary: { errors: 0, warnings: 0 } }),
  },
} as const;

describe.each(["/api/v1/validate", "/api/v1/generate-sql"] as const)("%s", (path) => {
  it("passes a contract-conforming engine answer through unchanged", async () => {
    engine.replies = [ENGINE_REPLIES[path]];
    expectContract(path, await post(make(), path, "{}"));
  });

  it("413 for a body over 10 MB", async () => {
    expectContract(path, await post(make(), path, Buffer.alloc(10 * 1024 * 1024 + 1, 0x20)));
  });

  it("415 for a non-JSON body", async () => {
    expectContract(path, await post(make(), path, "x", "text/plain"));
  });

  it("429 past the rate limit", async () => {
    const app = make({ rateLimitPerMinute: 1 });
    await post(app, path, "{}");
    const limited = await post(app, path, "{}");
    expect(limited.statusCode).toBe(429);
    expectContract(path, limited);
  });

  it("503 when the engine is unreachable", async () => {
    expectContract(path, await post(make({ engineUrl: "http://127.0.0.1:9" }), path, "{}"));
  });

  it("504 when the engine is too slow", async () => {
    engine.replies = [{ status: 200, body: "{}", delayMs: 500 }];
    expectContract(path, await post(make({ engineTimeoutMs: 100 }), path, "{}"));
  });
});
