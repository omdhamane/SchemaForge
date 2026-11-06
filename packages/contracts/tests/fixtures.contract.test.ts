/**
 * Contract tests for canonical-schema.v1 fixtures (T015, Constitution V.4, FR-084, FR-086).
 *
 * Every engine that reads SchemaForge files (TypeScript now, Python in feature 003) must accept
 * exactly the files in `valid/` and `semantic/`, and reject every file in `invalid-structure/`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import validate from "../generated/ts/validate.js";

const FIXTURES = fileURLToPath(new URL("../fixtures/canonical-schema/v1/", import.meta.url));

function jsonFiles(folder: string): string[] {
  const dir = join(FIXTURES, folder);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json") && !name.endsWith(".expected.json"))
    .sort();
}

function load(folder: string, name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, folder, name), "utf8"));
}

function errorsOf(): string {
  return JSON.stringify(validate.errors ?? [], null, 2);
}

describe("canonical-schema.v1 structural validation", () => {
  it("has at least the base valid fixtures and one invalid fixture per structural rule", () => {
    expect(jsonFiles("valid")).toEqual(expect.arrayContaining(["empty.json", "minimal.json"]));
    expect(jsonFiles("invalid-structure").length).toBeGreaterThanOrEqual(15);
  });

  describe.each(jsonFiles("valid"))("valid/%s", (name) => {
    it("passes structural validation", () => {
      const ok = validate(load("valid", name));
      expect(ok, errorsOf()).toBe(true);
    });
  });

  describe.each(jsonFiles("semantic"))("semantic/%s", (name) => {
    it("passes structural validation (semantic problems must not block opening)", () => {
      const ok = validate(load("semantic", name));
      expect(ok, errorsOf()).toBe(true);
    });
  });

  describe.each(jsonFiles("invalid-structure"))("invalid-structure/%s", (name) => {
    it("is rejected by structural validation", () => {
      expect(validate(load("invalid-structure", name))).toBe(false);
      expect(validate.errors?.length ?? 0).toBeGreaterThan(0);
    });
  });
});

describe("semantic fixture expectations", () => {
  describe.each(jsonFiles("semantic"))("semantic/%s", (name) => {
    it("has a NAME.expected.json shaped [{ code, targetId }]", () => {
      const expectedPath = join(FIXTURES, "semantic", name.replace(/\.json$/, ".expected.json"));
      expect(existsSync(expectedPath), `missing ${expectedPath}`).toBe(true);
      const expected: unknown = JSON.parse(readFileSync(expectedPath, "utf8"));
      expect(Array.isArray(expected)).toBe(true);
      for (const entry of expected as unknown[]) {
        expect(entry).toEqual({
          code: expect.stringMatching(/^SF-V\d{3}$/),
          targetId: expect.any(String),
        });
      }
    });
  });
});
