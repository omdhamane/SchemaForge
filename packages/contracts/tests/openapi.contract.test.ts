/**
 * The schema engine's public API contract (feature 003, T009; Constitution III.1, III.2, V.4).
 *
 * The OpenAPI document must be valid OpenAPI 3.1, every `$ref` must resolve (including the shared
 * canonical schema), and every endpoint must exist under /api/v1. Feature 007 adds
 * /api/v1/import-sql: it takes `text/plain`, answers with an ImportResult, uses the error envelope
 * for every 4xx/5xx, and the gateway and the engine both serve exactly that path.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import SwaggerParser from "@apidevtools/swagger-parser";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const OPENAPI_PATH = fileURLToPath(new URL("../openapi/schema-engine.v1.yaml", import.meta.url));
const REPO = (relative: string) => fileURLToPath(new URL(`../../../${relative}`, import.meta.url));
// The paths the gateway forwards to the engine. Feature 018 adds /api/v1/sql/analyze, which only
// the sandbox orchestrator calls: the gateway never exposes it.
const GATEWAY_ENGINE_PATHS = ["/api/v1/generate-sql", "/api/v1/import-sql", "/api/v1/validate"];
const ENGINE_PATHS = [...GATEWAY_ENGINE_PATHS, "/api/v1/sql/analyze"].sort();
const OPERATION_IDS: Record<string, string> = {
  "/api/v1/validate": "validateModel",
  "/api/v1/generate-sql": "generateSql",
  "/api/v1/import-sql": "importSql",
  "/api/v1/sql/analyze": "analyzeSql",
};

type EngineOperation = {
  operationId?: string;
  requestBody?: { content: Record<string, unknown> };
  parameters?: Array<{
    name: string;
    in: string;
    required?: boolean;
    schema?: { enum?: string[] };
  }>;
  responses: Record<
    string,
    { content?: Record<string, { schema?: { required?: string[]; properties?: object } }> }
  >;
};

describe("openapi/schema-engine.v1.yaml", () => {
  it("exists in packages/contracts", () => {
    expect(existsSync(OPENAPI_PATH)).toBe(true);
  });

  it("is OpenAPI 3.1 with versioned validate, generate-sql and import-sql endpoints", () => {
    const doc = parse(readFileSync(OPENAPI_PATH, "utf8")) as {
      openapi: string;
      paths: Record<string, Record<string, unknown>>;
    };
    expect(doc.openapi).toMatch(/^3\.1\./);
    expect(Object.keys(doc.paths).sort()).toEqual(ENGINE_PATHS);
    for (const path of ENGINE_PATHS) {
      expect(Object.keys(doc.paths[path] ?? {}), path).toEqual(["post"]);
    }
  });

  it("gives every operation its operationId and an error envelope for 4xx/5xx", async () => {
    const api = (await SwaggerParser.dereference(OPENAPI_PATH)) as unknown as {
      paths: Record<string, { post: EngineOperation }>;
    };
    for (const path of ENGINE_PATHS) {
      const op = api.paths[path]!.post;
      expect(op.operationId, path).toBe(OPERATION_IDS[path]);
      for (const [status, response] of Object.entries(op.responses)) {
        if (Number(status) < 400) continue;
        for (const media of Object.values(response.content ?? {})) {
          const schema = media.schema as { required?: string[]; oneOf?: unknown[] } | undefined;
          // generate-sql's 422 is a oneOf of two envelopes; each has the envelope fields.
          const variants = (schema?.oneOf as { required?: string[] }[] | undefined) ?? [schema];
          for (const variant of variants) {
            expect(variant?.required, `${op.operationId} ${status}`).toEqual(
              expect.arrayContaining(["code", "message", "correlationId"]),
            );
          }
        }
      }
    }
  });

  it("import-sql takes text/plain and answers with an ImportResult (feature 007)", async () => {
    const api = (await SwaggerParser.dereference(OPENAPI_PATH)) as unknown as {
      paths: Record<string, { post: EngineOperation }>;
    };
    const op = api.paths["/api/v1/import-sql"]!.post;
    expect(Object.keys(op.requestBody?.content ?? {})).toEqual(["text/plain"]);
    const result = op.responses["200"]?.content?.["application/json"]?.schema;
    // Feature 012: the rules the script was read with, and the optional `dialect` query parameter.
    // Feature 014: the INSERT rows as read.
    expect(result?.required).toEqual(["document", "summary", "report", "dialect", "inserts"]);
    const dialect = (op.parameters ?? []).find((p) => p.name === "dialect");
    expect(dialect?.in).toBe("query");
    expect(dialect?.required).toBe(false);
    expect(dialect?.schema?.enum).toEqual(["auto", "postgresql", "sqlserver"]);
    expect(Object.keys(op.responses).sort()).toEqual(
      ["200", "413", "415", "422", "429", "500", "503", "504"].sort(),
    );
  });

  it("the gateway and the engine serve exactly the documented paths", () => {
    // The gateway forwards each engine path (services/api-gateway/src/server.ts) ...
    const gateway = readFileSync(REPO("services/api-gateway/src/server.ts"), "utf8");
    for (const path of GATEWAY_ENGINE_PATHS) {
      expect(gateway, `gateway ${path}`).toContain(`"${path}"`);
    }
    expect(gateway).not.toContain('"/api/v1/sql/analyze"');
    // ... and the engine defines each under its /api/v1 router (api/routes.py).
    const engine = readFileSync(
      REPO("services/schema-engine/src/schema_engine/api/routes.py"),
      "utf8",
    );
    expect(engine).toContain('APIRouter(prefix="/api/v1"');
    const routes = [...engine.matchAll(/@router\.post\("([^"]+)"\)/g)].map((m) => `/api/v1${m[1]}`);
    expect(routes.sort()).toEqual(ENGINE_PATHS);
  });

  it("validates as OpenAPI and resolves every $ref", async () => {
    // validate() checks the document against the OpenAPI 3.1 schema and dereferences every
    // $ref, including the relative reference to canonical-schema.v1.json.
    const api = (await SwaggerParser.validate(OPENAPI_PATH)) as unknown as {
      paths: Record<
        string,
        { post: { requestBody: { content: Record<string, { schema: { title?: string } }> } } }
      >;
    };
    const body = api.paths["/api/v1/generate-sql"]?.post.requestBody.content["application/json"];
    expect(body?.schema.title).toBe("Model");
  });
});

/**
 * Feature 004 (T010; FR-044): the identity and projects APIs. Each document is valid OpenAPI 3.1,
 * every `$ref` resolves (projects references the canonical schema), every operation has an
 * operationId, and every error response uses the shared envelope.
 */
const FEATURE_004 = {
  "identity.v1.yaml": [
    "/api/v1/auth/me",
    "/api/v1/auth/refresh",
    "/api/v1/auth/sign-in",
    "/api/v1/auth/sign-out",
    "/api/v1/auth/sign-up",
  ],
  "projects.v1.yaml": [
    "/api/v1/projects",
    "/api/v1/projects/overview",
    "/api/v1/projects/{projectId}",
    "/api/v1/projects/{projectId}/duplicate",
    "/api/v1/projects/{projectId}/revisions",
    "/api/v1/projects/{projectId}/revisions/{number}/document",
    "/api/v1/projects/{projectId}/revisions/{number}/restore",
  ],
} as const;

type Operation = { operationId?: string; responses: Record<string, unknown> };

describe.each(Object.entries(FEATURE_004))("openapi/%s", (file, paths) => {
  const path = fileURLToPath(new URL(`../openapi/${file}`, import.meta.url));

  it("is OpenAPI 3.1 with exactly the planned /api/v1 paths", () => {
    const doc = parse(readFileSync(path, "utf8")) as { openapi: string; paths: object };
    expect(doc.openapi).toMatch(/^3\.1\./);
    expect(Object.keys(doc.paths).sort()).toEqual([...paths].sort());
  });

  it("validates as OpenAPI and resolves every $ref", async () => {
    await expect(SwaggerParser.validate(path)).resolves.toBeTruthy();
  });

  it("gives every operation an operationId and an error envelope for 4xx/5xx", async () => {
    const api = (await SwaggerParser.dereference(path)) as unknown as {
      paths: Record<string, Record<string, Operation | unknown[]>>;
    };
    for (const item of Object.values(api.paths)) {
      for (const [method, operation] of Object.entries(item)) {
        if (method === "parameters") continue;
        const op = operation as Operation;
        expect(op.operationId, method).toBeTruthy();
        for (const [status, response] of Object.entries(op.responses)) {
          if (Number(status) < 400) continue;
          const schema = (
            response as { content?: Record<string, { schema?: { required?: string[] } }> }
          ).content?.["application/json"]?.schema;
          expect(schema?.required, `${op.operationId} ${status}`).toEqual(
            expect.arrayContaining(["code", "message", "correlationId"]),
          );
        }
      }
    }
  });
});

/**
 * Feature 013 (T004): the sandbox API gains API sessions and the generated API's pass-through
 * paths. The document stays valid OpenAPI 3.1 with every `$ref` resolved.
 */
describe("openapi/sandbox.v1.yaml", () => {
  const path = fileURLToPath(new URL("../openapi/sandbox.v1.yaml", import.meta.url));

  it("is OpenAPI 3.1 with the run and API-session paths", () => {
    const doc = parse(readFileSync(path, "utf8")) as {
      openapi: string;
      paths: Record<string, Record<string, { operationId?: string }>>;
    };
    expect(doc.openapi).toMatch(/^3\.1\./);
    expect(Object.keys(doc.paths).sort()).toEqual(
      [
        "/api/v1/projects/{projectId}/sandbox",
        "/api/v1/projects/{projectId}/sandbox-runs",
        "/api/v1/projects/{projectId}/sandbox-runs/{runId}",
        "/api/v1/projects/{projectId}/sandbox-runs/{runId}/script",
        "/api/v1/projects/{projectId}/sandbox-runs/{runId}/cancel",
        "/api/v1/projects/{projectId}/api-sessions",
        "/api/v1/projects/{projectId}/api-sessions/{sessionId}",
        "/api/v1/projects/{projectId}/api-sessions/{sessionId}/openapi.json",
        "/api/v1/projects/{projectId}/api-sessions/{sessionId}/rest/{table}",
        "/api/v1/projects/{projectId}/api-sessions/{sessionId}/rest/{table}/{key}",
        "/api/v1/projects/{projectId}/worksheet-sessions",
        "/api/v1/projects/{projectId}/worksheet-sessions/{sessionId}",
        "/api/v1/projects/{projectId}/worksheet-sessions/{sessionId}/queries",
        "/api/v1/projects/{projectId}/worksheet-sessions/{sessionId}/queries/{queryId}",
      ].sort(),
    );
    const sessions = "/api/v1/projects/{projectId}/api-sessions/{sessionId}";
    expect(Object.keys(doc.paths[sessions] ?? {}).sort()).toEqual(["delete", "get", "parameters"]);
    expect(Object.keys(doc.paths[`${sessions}/rest/{table}`] ?? {}).sort()).toEqual([
      "get",
      "parameters",
      "post",
    ]);
    expect(Object.keys(doc.paths[`${sessions}/rest/{table}/{key}`] ?? {}).sort()).toEqual([
      "delete",
      "get",
      "parameters",
      "patch",
    ]);
  });

  it("validates as OpenAPI and resolves every $ref", async () => {
    await expect(SwaggerParser.validate(path)).resolves.toBeTruthy();
  });

  it("the start request carries only the revision", () => {
    const doc = parse(readFileSync(path, "utf8")) as {
      paths: Record<
        string,
        { post: { requestBody: { content: Record<string, { schema: Record<string, unknown> }> } } }
      >;
    };
    const schema =
      doc.paths["/api/v1/projects/{projectId}/api-sessions"]?.post.requestBody.content[
        "application/json"
      ]?.schema;
    expect(schema?.additionalProperties).toBe(false);
    expect(Object.keys(schema?.properties as object)).toEqual(["revision"]);
  });
});
