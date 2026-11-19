/**
 * Builds dist/tokens.css from tokens.json (T019, FR-001, Constitution VIII.3).
 *
 * Output is a Tailwind v4 `@theme static` block:
 *   - `--color-*: initial` removes Tailwind's default palette, so only token colors exist
 *     (a stray `bg-red-500` produces no CSS at all);
 *   - raw tokens become `--color-sf-<name>` (e.g. `bg-sf-navy`), plus `--color-white` and
 *     `--color-black` for opacity utilities such as `bg-black/10`;
 *   - semantic tokens become `--color-<name>` referencing the raw ones (e.g. `bg-header`);
 *   - feature 006: `size` → `--spacing-<name>` (`h-header`, `w-properties`), `radius` →
 *     `--radius-<name>` (`rounded-card`), `shadow` → `--shadow-<name>` (`shadow-card`) and `text`
 *     → `--text-<name>` (`text-caption`). Lengths must be pixel values.
 * `static` makes Tailwind emit every variable, so CSS can reference them with var().
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface Tokens {
  color: Record<string, Record<string, string>>;
  size?: Record<string, string>;
  radius?: Record<string, string>;
  shadow?: Record<string, string>;
  text?: Record<string, string>;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;
const REF = /^\{color\.([\w-]+)\.([\w-]+)\}$/;
const PX = /^\d+(\.\d+)?px$/;

/** `--<prefix>-<name>: <value>;` lines for a group; lengths must be pixel values. */
function group(
  entries: Record<string, string> | undefined,
  prefix: string,
  path: string,
  lengths: boolean,
): string[] {
  return Object.entries(entries ?? {}).map(([name, value]) => {
    if (lengths && !PX.test(value))
      throw new Error(`${path}.${name}: expected a px length, got ${value}`);
    return `  --${prefix}-${name}: ${value};`;
  });
}

/** Returns the generated CSS for the given tokens. Throws on malformed values or references. */
export function buildCss(tokens: Tokens): string {
  const lines: string[] = [];
  const raw = new Map<string, string>();

  for (const [group, entries] of Object.entries(tokens.color)) {
    if (group === "semantic") continue;
    for (const [name, value] of Object.entries(entries)) {
      if (!HEX.test(value))
        throw new Error(`color.${group}.${name}: expected #RRGGBB, got ${value}`);
      if (raw.has(name)) throw new Error(`Duplicate raw token name "${name}"`);
      raw.set(name, value.toUpperCase());
    }
  }

  lines.push("  --color-*: initial;");
  lines.push(`  --color-white: ${raw.get("white") ?? "#FFFFFF"};`);
  lines.push(`  --color-black: ${raw.get("black") ?? "#000000"};`);
  for (const [name, value] of raw) lines.push(`  --color-sf-${name}: ${value};`);

  for (const [name, value] of Object.entries(tokens.color.semantic ?? {})) {
    const match = REF.exec(value);
    const target = match?.[2];
    if (
      !match ||
      !target ||
      !raw.has(target) ||
      tokens.color[match[1] ?? ""]?.[target] === undefined
    ) {
      throw new Error(`color.semantic.${name}: unresolvable reference ${value}`);
    }
    lines.push(`  --color-${name}: var(--color-sf-${target});`);
  }

  lines.push(...group(tokens.size, "spacing", "size", true));
  lines.push(...group(tokens.radius, "radius", "radius", true));
  lines.push(...group(tokens.shadow, "shadow", "shadow", false));
  lines.push(...group(tokens.text, "text", "text", true));

  return [
    "/* GENERATED FILE — DO NOT EDIT. Source: packages/design-tokens/tokens.json */",
    "@theme static {",
    ...lines,
    "}",
    "",
  ].join("\n");
}

function main(): void {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const tokens = JSON.parse(readFileSync(join(root, "tokens.json"), "utf8")) as Tokens;
  const out = join(root, "dist/tokens.css");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buildCss(tokens), "utf8");
  console.log("wrote dist/tokens.css");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
