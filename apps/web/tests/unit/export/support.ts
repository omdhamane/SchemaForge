/** Feature 008 test helpers: fixtures and a deterministic text measurer. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Model } from "@/domain/model";
import { safeParse } from "@/domain/serialization/parse";
import type { FontKey, Measure } from "@/domain/export/scene";

const FIXTURES = join(
  import.meta.dirname,
  "../../../../../packages/contracts/fixtures/canonical-schema/v1",
);

export function fixture(name: string, dir = "valid"): Model {
  const result = safeParse(new Uint8Array(readFileSync(join(FIXTURES, dir, name))));
  if (!result.ok) throw new Error(`${name}: ${result.message}`);
  return result.model;
}

/** 7 px per code point (8 for bold fonts): easy to reason about in assertions. */
export const fakeMeasure: Measure = (text: string, font: FontKey) =>
  [...text].length * (font === "header" || font === "nameKey" || font === "keyBadge" ? 8 : 7);
