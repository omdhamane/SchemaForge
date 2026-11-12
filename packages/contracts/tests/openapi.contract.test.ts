/**
 * The schema engine's public API contract (feature 003, T009; Constitution III.1, III.2, V.4).
 *
 * The OpenAPI document must be valid OpenAPI 3.1, every `$ref` must resolve (including the shared
 * canonical schema), and both endpoints must exist under /api/v1.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import SwaggerParser from "@apidevtools/swagger-parser";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const OPENAPI_PATH = fileURLToPath(new URL("../openapi/schema-engine.v1.yaml", import.meta.url));

describe("openapi/schema-engine.v1.yaml", () => {
  it("exists in packages/contracts", () => {
    expect(existsSync(OPENAPI_PATH)).toBe(true);
  });

  it("is OpenAPI 3.1 with versioned validate and generate-sql endpoints", () => {
    const doc = parse(readFileSync(OPENAPI_PATH, "utf8")) as {
      openapi: string;
      paths: Record<string, Record<string, unknown>>;
    };
    expect(doc.openapi).toMatch(/^3\.1\./);
    expect(Object.keys(doc.paths).sort()).toEqual(["/api/v1/generate-sql", "/api/v1/validate"]);
    expect(Object.keys(doc.paths["/api/v1/validate"] ?? {})).toEqual(["post"]);
    expect(Object.keys(doc.paths["/api/v1/generate-sql"] ?? {})).toEqual(["post"]);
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
