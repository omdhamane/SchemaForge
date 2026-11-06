/**
 * Filesystem paths for tests. Vitest runs with `apps/web` as its root, and in the jsdom
 * environment `import.meta.url` is not a `file:` URL, so paths are resolved from the cwd.
 */
import { resolve } from "node:path";

export const REPO_ROOT = resolve(process.cwd(), "../..");
export const CONTRACTS_DIR = resolve(REPO_ROOT, "packages/contracts");
export const CANONICAL_SCHEMA_PATH = resolve(
  CONTRACTS_DIR,
  "canonical-schema/v1/canonical-schema.v1.json",
);
export const FIXTURES_DIR = resolve(CONTRACTS_DIR, "fixtures/canonical-schema/v1");
export const FEATURE_CONTRACTS_DIR = resolve(REPO_ROOT, "specs/001-visual-schema-editor/contracts");
