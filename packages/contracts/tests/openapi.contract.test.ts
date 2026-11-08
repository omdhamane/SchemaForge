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
