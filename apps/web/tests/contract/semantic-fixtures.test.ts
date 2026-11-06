/**
 * T028 — cross-engine semantic contract (Constitution V.4, FR-072).
 *
 * For every packages/contracts/fixtures/canonical-schema/v1/semantic/NAME.json the editor's engine
 * must report exactly the `{ code, targetId }` set in NAME.expected.json (order-insensitive), and
 * every valid/ fixture must produce zero issues. The Python schema engine (feature 003) runs the
 * same fixtures.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Model } from "@/domain/model";
import { createDefaultValidationEngine } from "@/domain/validation/rules";
import { FEATURE_CONTRACTS_DIR, FIXTURES_DIR } from "../support/paths";

interface Expected {
  code: string;
  targetId: string;
}

function fixtures(folder: string): string[] {
  const dir = join(FIXTURES_DIR, folder);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json") && !name.endsWith(".expected.json"))
    .sort();
}

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const key = (e: Expected) => `${e.code} ${e.targetId}`;

const engine = createDefaultValidationEngine();

describe("valid fixtures produce zero issues", () => {
  it.each(fixtures("valid"))("valid/%s", (name) => {
    const model = readJson<Model>(join(FIXTURES_DIR, "valid", name));
    expect(engine.validate(model)).toEqual([]);
  });
});

describe("semantic fixtures produce exactly the expected issues", () => {
  const names = fixtures("semantic");
  it.skipIf(names.length > 0)("no semantic fixtures yet (added by T039, T057)", () => {});

  it.each(names)("semantic/%s", (name) => {
    const model = readJson<Model>(join(FIXTURES_DIR, "semantic", name));
    const expected = readJson<Expected[]>(
      join(FIXTURES_DIR, "semantic", name.replace(/\.json$/, ".expected.json")),
    );
    const actual = engine.validate(model).map(({ code, targetId }) => ({ code, targetId }));
    expect(actual.map(key).sort()).toEqual(expected.map(key).sort());
  });
});

describe("rule coverage", () => {
  const catalog = readFileSync(join(FEATURE_CONTRACTS_DIR, "validation-rules.md"), "utf8");
  const catalogCodes = [...new Set(catalog.match(/SF-V\d{3}/g) ?? [])].sort();

  const coveredCodes = new Set(
    fixtures("semantic").flatMap((name) =>
      readJson<Expected[]>(
        join(FIXTURES_DIR, "semantic", name.replace(/\.json$/, ".expected.json")),
      ).map((e) => e.code),
    ),
  );

  it("reads a non-empty rule catalog", () => {
    expect(catalogCodes.length).toBeGreaterThan(20);
  });

  // Expected to fail until US1 (T039) and US2 (T057) add a fixture for every code. Written with
  // `it.fails` so the suite stays green meanwhile (Constitution V.7); once every code is covered
  // this turns red, and it must be changed to a plain `it` (planned with T057).
  it.fails("every code in contracts/validation-rules.md has ≥ 1 semantic fixture", () => {
    const missing = catalogCodes.filter((code) => !coveredCodes.has(code));
    expect(missing).toEqual([]);
  });
});
