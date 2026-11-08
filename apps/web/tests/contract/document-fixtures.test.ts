/**
 * Document parsing parity, editor side (feature 003, T015; contracts/document-parsing.md).
 *
 * The editor's reader is the reference. Every file in the shared fixture folders must be accepted
 * or refused here at the stage named in `document-reasons.json`; the Python schema engine runs
 * the same assertions (services/schema-engine/tests/parity/test_document_fixtures.py).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { safeParse } from "@/domain/serialization/parse";
import { FIXTURES_DIR } from "../support/paths";

type Reason =
  | "INVALID_UTF8"
  | "INVALID_JSON"
  | "INVALID_UNICODE"
  | "NOT_A_MODEL"
  | "UNSUPPORTED_FORMAT_VERSION"
  | "SCHEMA_VIOLATION";

const REASONS = (
  JSON.parse(readFileSync(join(FIXTURES_DIR, "document-reasons.json"), "utf8")) as {
    reasons: Record<string, Reason>;
  }
).reasons;

/** Maps the editor's refusal message (parse.ts) to its stage. */
function stageOf(message: string): Reason | "TOO_LARGE" | "UNKNOWN" {
  if (message === "The file is larger than 10 MB.") return "TOO_LARGE";
  if (message === "The file is not valid UTF-8 text.") return "INVALID_UTF8";
  if (message === "The file is not valid JSON.") return "INVALID_JSON";
  if (message === "The file contains invalid Unicode text.") return "INVALID_UNICODE";
  if (message === "This file is not a SchemaForge model.") return "NOT_A_MODEL";
  if (message.startsWith("Unsupported format version ")) return "UNSUPPORTED_FORMAT_VERSION";
  if (message.startsWith("This file is not a valid SchemaForge model: ")) return "SCHEMA_VIOLATION";
  return "UNKNOWN";
}

const files = (folder: string) =>
  readdirSync(join(FIXTURES_DIR, folder))
    .filter((name) => name.endsWith(".json") && !name.endsWith(".expected.json"))
    .sort();

const open = (folder: string, name: string) =>
  safeParse(readFileSync(join(FIXTURES_DIR, folder, name)));

describe.each(["valid", "reader", "semantic"])("%s/ fixtures are accepted", (folder) => {
  it.each(files(folder))("%s", (name) => {
    const result = open(folder, name);
    expect(result.ok, result.ok ? "" : result.message).toBe(true);
  });
});

describe.each(["invalid-structure", "refused"])("%s/ fixtures are refused", (folder) => {
  it.each(files(folder))("%s at the stage in document-reasons.json", (name) => {
    const result = open(folder, name);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(stageOf(result.message)).toBe(REASONS[`${folder}/${name}`]);
  });
});
