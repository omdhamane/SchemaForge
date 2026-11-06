/**
 * Code generation for canonical-schema.v1 (T014, Constitution III.4, research R1).
 *
 * Generates, from the authoritative JSON Schema:
 *   - generated/ts/types.ts       TypeScript types (json-schema-to-typescript)
 *   - generated/ts/validate.js    Ajv standalone validator (ESM, precompiled: no runtime compile,
 *                                 so the editor can run under a CSP without `unsafe-eval`)
 *   - generated/ts/validate.d.ts  Types for the validator
 *   - generated/ts/index.ts       Barrel export
 *
 * Usage:
 *   tsx scripts/generate.ts           write the files
 *   tsx scripts/generate.ts --check   exit 1 if any generated file differs from the schema output
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import standaloneCode from "ajv/dist/standalone/index.js";
import { compile } from "json-schema-to-typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCHEMA_PATH = join(ROOT, "canonical-schema/v1/canonical-schema.v1.json");
const OUT_DIR = join(ROOT, "generated/ts");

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

  const outputs: Record<string, string> = {
    "types.ts": await generateTypes(schema),
    "validate.js": generateValidator(schema),
    "validate.d.ts": VALIDATOR_TYPES,
    "index.ts": INDEX,
  };

  if (check) {
    const stale = Object.entries(outputs)
      .filter(([file, content]) => {
        const path = join(OUT_DIR, file);
        return !existsSync(path) || readFileSync(path, "utf8") !== content;
      })
      .map(([file]) => relative(ROOT, join(OUT_DIR, file)));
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

  for (const [file, content] of Object.entries(outputs)) {
    const path = join(OUT_DIR, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf8");
    console.log(`wrote ${relative(ROOT, path)}`);
  }
}

await main();
