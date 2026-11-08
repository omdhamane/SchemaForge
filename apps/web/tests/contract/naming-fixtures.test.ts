/**
 * T038 — derived default names (FR-033, FR-036, contracts/naming.md). The Python schema engine
 * (feature 003) must derive identical names for the same fixtures.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Model } from "@/domain/model";
import { deriveNames, utf8ByteLength } from "@/domain/naming";
import { CONTRACTS_DIR } from "../support/paths";

const NAMING_DIR = join(CONTRACTS_DIR, "fixtures/naming");
const files = readdirSync(NAMING_DIR)
  .filter((f) => f.endsWith(".json"))
  .sort();

describe("naming fixtures", () => {
  it.each(files)("naming/%s", (file) => {
    const { model, expected } = JSON.parse(readFileSync(join(NAMING_DIR, file), "utf8")) as {
      model: Model;
      expected: Record<string, string>;
    };
    const derived = deriveNames(model);
    expect(Object.fromEntries(derived)).toEqual(expected);
    for (const name of derived.values()) expect(utf8ByteLength(name)).toBeLessThanOrEqual(63);
  });
});

describe("utf8ByteLength", () => {
  it("counts UTF-8 bytes, not UTF-16 code units", () => {
    expect(utf8ByteLength("abc")).toBe(3);
    expect(utf8ByteLength("é")).toBe(2);
    expect(utf8ByteLength("€")).toBe(3);
    expect(utf8ByteLength("😀")).toBe(4);
  });
});
