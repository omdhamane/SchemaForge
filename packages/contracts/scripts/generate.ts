/**
 * Code generation for canonical-schema.v1 (T014, Constitution III.4, research R1).
 *
 * Generates, from the authoritative JSON Schema:
 *   - generated/ts/types.ts       TypeScript types (json-schema-to-typescript)
 *   - generated/ts/validate.js    Ajv standalone validator (ESM, precompiled: no runtime compile,
 *                                 so the editor can run under a CSP without `unsafe-eval`)
 *   - generated/ts/validate.d.ts  Types for the validator
 *   - generated/ts/index.ts       Barrel export
 *   - services/schema-engine/src/schema_engine/model/canonical.py
 *                                 Pydantic v2 models for the schema engine (feature 003, T010;
 *                                 Constitution VI.3), via datamodel-code-generator run with `uv`
 *
 * and from the schema engine's OpenAPI document (openapi/schema-engine.v1.yaml):
 *   - apps/web/src/lib/api/generated/schema-engine.ts
 *                                 Editor client types (openapi-typescript; FR-007, III.4)
 * and from the feature 004 documents (openapi/identity.v1.yaml, openapi/projects.v1.yaml):
 *   - apps/web/src/lib/api/generated/identity.ts, projects.ts
 *                                 Editor client types (openapi-typescript; FR-044, III.4)
 *
 * Usage:
 *   tsx scripts/generate.ts           write the files
 *   tsx scripts/generate.ts --check   exit 1 if any generated file differs from the schema output
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import standaloneCode from "ajv/dist/standalone/index.js";
import { compile } from "json-schema-to-typescript";
import openapiTS, { astToString } from "openapi-typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCHEMA_PATH = join(ROOT, "canonical-schema/v1/canonical-schema.v1.json");
const OUT_DIR = join(ROOT, "generated/ts");
const REPO_ROOT = join(ROOT, "../..");
const OPENAPI_PATH = join(ROOT, "openapi/schema-engine.v1.yaml");
const ENGINE_DIR = join(REPO_ROOT, "services/schema-engine");
const ENGINE_MODELS = join(ENGINE_DIR, "src/schema_engine/model/canonical.py");
const EDITOR_CLIENT = join(REPO_ROOT, "apps/web/src/lib/api/generated/schema-engine.ts");
// Feature 004 (T011; FR-044): the identity and projects APIs, each with its own editor client.
const FEATURE_004_CLIENTS = ["identity", "projects"].map((name) => ({
  source: join(ROOT, `openapi/${name}.v1.yaml`),
  output: join(REPO_ROOT, `apps/web/src/lib/api/generated/${name}.ts`),
  banner: `/* eslint-disable */
// GENERATED FILE — DO NOT EDIT.
// Source: packages/contracts/openapi/${name}.v1.yaml
// Regenerate with: pnpm --filter contracts generate
`,
}));

const BANNER = `/* eslint-disable */
// GENERATED FILE — DO NOT EDIT.
// Source: packages/contracts/canonical-schema/v1/canonical-schema.v1.json
// Regenerate with: pnpm --filter contracts generate`;

async function generateTypes(schema: Record<string, unknown>): Promise<string> {
  const ts = await compile(schema as Parameters<typeof compile>[0], "Model", {
    bannerComment: BANNER,
    additionalProperties: false,
    unreachableDefinitions: true,
    strictIndexSignatures: true,
    style: { printWidth: 100, singleQuote: false, trailingComma: "all" },
  });
  return ts.endsWith("\n") ? ts : `${ts}\n`;
}

function generateValidator(schema: Record<string, unknown>): string {
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    code: { source: true, esm: true, lines: true },
  });
  const validate = ajv.compile(schema);
  const code = inlineRuntimeHelpers(standaloneCode(ajv, validate));
  if (/\brequire\(/.test(code)) {
    throw new Error("Standalone validator still contains require(); add an inline helper.");
  }
  return `${BANNER}\n${code}\n`;
}

/**
 * Ajv's ESM standalone output still emits CommonJS `require()` for runtime helpers, which breaks
 * in the browser. Replace each known helper with an inline, dependency-free equivalent so the
 * generated validator has no imports at all.
 */
function inlineRuntimeHelpers(code: string): string {
  const UCS2_REQUIRE = /const (\w+) = require\("ajv\/dist\/runtime\/ucs2length"\)\.default;/g;
  // Same semantics as ajv/dist/runtime/ucs2length: string length in Unicode code points.
  return code.replace(
    UCS2_REQUIRE,
    (_match, name: string) =>
      `const ${name} = function ucs2length(str) { let length = 0; let pos = 0; ` +
      `const len = str.length; while (pos < len) { length++; const value = str.charCodeAt(pos++); ` +
      `if (value >= 0xd800 && value <= 0xdbff && pos < len) { const next = str.charCodeAt(pos); ` +
      `if ((next & 0xfc00) === 0xdc00) pos++; } } return length; };`,
  );
}

const OPENAPI_BANNER = `/* eslint-disable */
// GENERATED FILE — DO NOT EDIT.
// Source: packages/contracts/openapi/schema-engine.v1.yaml
// Regenerate with: pnpm --filter contracts generate
`;

/** Editor client types for the schema engine API (openapi-typescript). */
async function generateEditorClient(): Promise<string> {
  const ast = await openapiTS(pathToFileURL(OPENAPI_PATH));
  return `${OPENAPI_BANNER}\n${astToString(ast)}`;
}

/**
 * Pydantic v2 models for the schema engine. datamodel-code-generator runs from the engine's own
 * directory with output on stdout, so its ruff formatting always uses the engine's pyproject.toml
 * settings and the result is byte-stable. The engine validates documents with `jsonschema`
 * against the same schema file first (research R1); these models only give typed access.
 */
function generateEngineModels(): string {
  const args = [
    "run",
    "--frozen",
    "--quiet",
    "datamodel-codegen",
    "--input",
    SCHEMA_PATH,
    "--input-file-type",
    "jsonschema",
    "--output-model-type",
    "pydantic_v2.BaseModel",
    "--target-python-version",
    "3.13",
    "--disable-timestamp",
    "--enable-faux-immutability",
    "--use-annotated",
    "--use-standard-collections",
    "--use-union-operator",
    "--use-title-as-name",
    "--collapse-root-models",
    "--use-type-alias",
    "--extra-fields",
    "forbid",
    "--formatters",
    "ruff-format",
  ];
  const result = spawnSync("uv", args, { cwd: ENGINE_DIR, encoding: "utf8" });
  if (result.error || result.status !== 0) {
    throw new Error(
      `datamodel-codegen failed (is uv installed? run "uv sync" in services/schema-engine):\n` +
        `${result.error?.message ?? ""}${result.stderr ?? ""}`,
    );
  }
  // The generator writes the input path into its header; keep the file machine-independent.
  const body = result.stdout
    .replace(/\r\n/g, "\n")
    .replace(/^#\s+filename:.*\n/m, "#   filename:  canonical-schema.v1.json\n");
  return (
    "# GENERATED FILE — DO NOT EDIT.\n" +
    "# Source: packages/contracts/canonical-schema/v1/canonical-schema.v1.json\n" +
    "# Regenerate with: pnpm --filter contracts generate\n" +
    body
  );
}

const VALIDATOR_TYPES = `${BANNER}
import type { ErrorObject } from "ajv";
import type { Model } from "./types";

/** Structural validator for canonical-schema.v1 files (FR-084). Precompiled; never uses eval. */
declare const validate: {
  (data: unknown): data is Model;
  errors?: ErrorObject[] | null;
};
export default validate;
`;

const INDEX = `${BANNER}
export * from "./types";
export { default as validateCanonicalModel } from "./validate.js";
`;

async function main(): Promise<void> {
  const check = process.argv.includes("--check");
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8")) as Record<string, unknown>;

  // Absolute path → content.
  const outputs: Record<string, string> = {
    [join(OUT_DIR, "types.ts")]: await generateTypes(schema),
    [join(OUT_DIR, "validate.js")]: generateValidator(schema),
    [join(OUT_DIR, "validate.d.ts")]: VALIDATOR_TYPES,
    [join(OUT_DIR, "index.ts")]: INDEX,
    [EDITOR_CLIENT]: await generateEditorClient(),
    [ENGINE_MODELS]: generateEngineModels(),
  };
  for (const client of FEATURE_004_CLIENTS) {
    outputs[client.output] = `${client.banner}
${astToString(await openapiTS(pathToFileURL(client.source)))}`;
  }

  if (check) {
    const stale = Object.entries(outputs)
      .filter(([path, content]) => !existsSync(path) || readFileSync(path, "utf8") !== content)
      .map(([path]) => relative(REPO_ROOT, path));
    if (stale.length > 0) {
      console.error(
        `Generated contract code is out of date (Constitution III.4):\n  ${stale.join("\n  ")}\n` +
          "Run: pnpm --filter contracts generate",
      );
      process.exit(1);
    }
    console.log("Generated contract code is up to date.");
    return;
  }

  for (const [path, content] of Object.entries(outputs)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf8");
    console.log(`wrote ${relative(REPO_ROOT, path)}`);
  }
}

await main();
