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
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { fileURLToPath, pathToFileURL } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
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
// Feature 005 (T010): the sandbox API's editor client, the same way.
const FEATURE_004_CLIENTS = ["identity", "projects", "sandbox"].map((name) => ({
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
  // Feature 005 (T010, T011; III.4): the orchestrator's C# clients and the C# message types.
  for (const spec of KIOTA_CLIENTS) Object.assign(outputs, generateKiotaClient(spec));
  outputs[join(DOTNET_DIR, "SandboxMessages/SandboxMessages.g.cs")] = generateMessageTypes();
  checkAsyncApi();

  if (check) {
    const generatedDirs = [...KIOTA_CLIENTS.map((spec) => spec.project), "SandboxMessages"].map(
      (project) => join(DOTNET_DIR, project),
    );
    const orphans = generatedDirs
      .flatMap((dir) => listCsFiles(dir))
      .filter((path) => !(path in outputs));
    const stale = Object.entries(outputs)
      .filter(([path, content]) => !existsSync(path) || readFileSync(path, "utf8") !== content)
      .map(([path]) => relative(REPO_ROOT, path))
      .concat(orphans.map((path) => `${relative(REPO_ROOT, path)} (no longer generated)`));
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

  for (const dir of [...KIOTA_CLIENTS.map((spec) => spec.project), "SandboxMessages"]) {
    for (const path of listCsFiles(join(DOTNET_DIR, dir))) {
      if (!(path in outputs)) rmSync(path);
    }
  }
  for (const [path, content] of Object.entries(outputs)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf8");
    console.log(`wrote ${relative(REPO_ROOT, path)}`);
  }
}

// ------------------------------------------------------------------------------------------------
// Feature 005 (T010): C# clients for the orchestrator, generated with Kiota (pinned dotnet tool in
// packages/contracts/dotnet-tools.json). Kiota can't resolve the relative $ref to the canonical
// schema on every platform, and both clients pass that document as raw bytes, so Kiota is given a
// copy of the contract in which that $ref (and only that one) is a plain JSON object schema.

const DOTNET_DIR = join(ROOT, "generated/dotnet");

interface KiotaSpec {
  source: string;
  project: string;
  className: string;
  include: string[];
}

const KIOTA_CLIENTS: KiotaSpec[] = [
  {
    source: "openapi/projects.v1.yaml",
    project: "ProjectsClient",
    className: "ProjectsApiClient",
    // Only what the orchestrator may call (ADR-0014): the project and a revision's document.
    include: ["/api/v1/projects/*#GET", "/api/v1/projects/*/revisions/*/document#GET"],
  },
  {
    source: "openapi/schema-engine.v1.yaml",
    project: "SchemaEngineClient",
    className: "SchemaEngineApiClient",
    include: ["/api/v1/generate*", "/api/v1/sql/analyze"],
  },
];

function withoutCanonicalRefs(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(withoutCanonicalRefs);
  if (node && typeof node === "object") {
    const record = node as Record<string, unknown>;
    if (typeof record.$ref === "string" && record.$ref.includes("canonical-schema")) {
      return { type: "object", additionalProperties: true };
    }
    return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, withoutCanonicalRefs(v)]));
  }
  return node;
}

function listCsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".cs"))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !/[\\/](bin|obj)[\\/]/.test(path))
    .sort();
}

let kiotaRestored = false;

function generateKiotaClient(spec: KiotaSpec): Record<string, string> {
  if (!kiotaRestored) {
    const restore = spawnSync("dotnet", ["tool", "restore"], { cwd: ROOT, encoding: "utf8" });
    if (restore.status !== 0) throw new Error(`dotnet tool restore failed:\n${restore.stderr}`);
    kiotaRestored = true;
  }
  const work = mkdtempSync(join(tmpdir(), "sf-kiota-"));
  try {
    const derived = join(work, "contract.yaml");
    const document = parseYaml(readFileSync(join(ROOT, spec.source), "utf8")) as unknown;
    writeFileSync(derived, stringifyYaml(withoutCanonicalRefs(document)), "utf8");
    const out = join(work, "out");
    const args = ["tool", "run", "kiota", "generate", "-l", "CSharp", "-d", derived];
    args.push("-c", spec.className, "-n", `SchemaForge.Contracts.${spec.project}`, "-o", out);
    for (const path of spec.include) args.push("--include-path", path);
    args.push("--exclude-backward-compatible", "--clean-output", "--log-level", "Warning");
    const result = spawnSync("dotnet", args, { cwd: ROOT, encoding: "utf8" });
    const files = listCsFiles(out);
    if (result.status !== 0 || files.length < 2) {
      throw new Error(`kiota failed for ${spec.source}:\n${result.stdout}${result.stderr}`);
    }
    const target = join(DOTNET_DIR, spec.project);
    return Object.fromEntries(
      files.map((file) => [
        join(target, relative(out, file)),
        readFileSync(file, "utf8").replace(/\r\n/g, "\n"),
      ]),
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------------------------------------
// Feature 005 (T011): C# message types from the AsyncAPI JSON Schemas. A small, deterministic
// emitter for exactly the schema features those files use (objects, arrays, nullable types, $ref
// between the files, titled nested objects); anything else is an error, so a schema change can't
// silently produce a wrong type.

const ASYNCAPI_DIR = join(ROOT, "asyncapi");
const SCHEMA_DIR = join(ASYNCAPI_DIR, "schemas");

type JsonSchema = Record<string, unknown>;

function loadSchema(file: string): JsonSchema {
  return JSON.parse(readFileSync(join(SCHEMA_DIR, file), "utf8")) as JsonSchema;
}

function pascal(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function generateMessageTypes(): string {
  const classes = new Map<string, string>();
  const order: string[] = [];

  const typeOf = (schema: JsonSchema, context: string): { type: string; nullable: boolean } => {
    if (typeof schema.$ref === "string") {
      const target = loadSchema(schema.$ref);
      return { type: emitClass(target), nullable: false };
    }
    if (Array.isArray(schema.oneOf)) {
      const options = schema.oneOf as JsonSchema[];
      const other = options.filter((option) => option.type !== "null");
      if (options.length !== 2 || other.length !== 1)
        throw new Error(`${context}: unsupported oneOf`);
      return { type: typeOf(other[0]!, context).type, nullable: true };
    }
    const types = Array.isArray(schema.type) ? (schema.type as string[]) : [schema.type as string];
    const nullable = types.includes("null");
    const base = types.filter((type) => type !== "null");
    if (base.length !== 1)
      throw new Error(`${context}: unsupported type ${JSON.stringify(schema.type)}`);
    switch (base[0]) {
      case "string":
        if (schema.format === "uuid") return { type: "Guid", nullable };
        if (schema.format === "date-time") return { type: "DateTimeOffset", nullable };
        return { type: "string", nullable };
      case "integer":
        return { type: "int", nullable };
      case "boolean":
        return { type: "bool", nullable };
      case "array":
        return {
          type: `IReadOnlyList<${typeOf(schema.items as JsonSchema, `${context}[]`).type}>`,
          nullable,
        };
      case "object":
        return { type: emitClass(schema), nullable };
      default:
        throw new Error(`${context}: unsupported type ${String(base[0])}`);
    }
  };

  const emitClass = (schema: JsonSchema): string => {
    const name = schema.title;
    if (typeof name !== "string") throw new Error("every object schema needs a title");
    if (classes.has(name)) return name;
    classes.set(name, "");
    const required = new Set((schema.required as string[] | undefined) ?? []);
    const properties = Object.entries((schema.properties as Record<string, JsonSchema>) ?? {});
    const members = properties.map(([property, propertySchema]) => {
      const { type, nullable } = typeOf(propertySchema, `${name}.${property}`);
      const description =
        typeof propertySchema.description === "string"
          ? `    /// <summary>${propertySchema.description.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</summary>\n`
          : "";
      const modifier = required.has(property) && !nullable ? "required " : "";
      const csType = required.has(property) && !nullable ? type : `${type}?`;
      return (
        `${description}    [JsonPropertyName("${property}")]\n` +
        `    public ${modifier}${csType} ${pascal(property)} { get; init; }`
      );
    });
    const summary =
      typeof schema.description === "string"
        ? `/// <summary>${schema.description.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</summary>\n`
        : "";
    classes.set(name, `${summary}public sealed record ${name}\n{\n${members.join("\n\n")}\n}`);
    order.push(name);
    return name;
  };

  const files = readdirSync(SCHEMA_DIR)
    .filter((file) => file.endsWith(".json"))
    .sort();
  for (const file of files) emitClass(loadSchema(file));
  const body = order.map((name) => classes.get(name)).join("\n\n");
  return `// <auto-generated/>
// GENERATED FILE — DO NOT EDIT.
// Source: packages/contracts/asyncapi/schemas/*.json
// Regenerate with: pnpm --filter contracts generate
#nullable enable
using System.Text.Json.Serialization;

namespace SchemaForge.Contracts.SandboxMessages;

${body}
`;
}

/** The AsyncAPI document's payloads must be the schema files, and each must compile (III.2). */
function checkAsyncApi(): void {
  const document = parseYaml(readFileSync(join(ASYNCAPI_DIR, "sandbox.v1.yaml"), "utf8")) as {
    components?: { messages?: Record<string, { payload?: { $ref?: string } }> };
  };
  const messages = Object.entries(document.components?.messages ?? {});
  if (messages.length === 0) throw new Error("asyncapi/sandbox.v1.yaml declares no messages");
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);
  for (const file of readdirSync(SCHEMA_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort()) {
    ajv.addSchema(loadSchema(file), file);
  }
  for (const [name, message] of messages) {
    const ref = message.payload?.$ref;
    if (!ref?.startsWith("./schemas/"))
      throw new Error(`message ${name}: payload must $ref ./schemas/*.json`);
    const file = ref.slice("./schemas/".length);
    if (!existsSync(join(SCHEMA_DIR, file))) throw new Error(`message ${name}: missing ${file}`);
    if (!ajv.getSchema(file)) throw new Error(`message ${name}: ${file} doesn't compile`);
    if (loadSchema(file).title !== name)
      throw new Error(`message ${name}: ${file} has another title`);
  }
}

await main();
