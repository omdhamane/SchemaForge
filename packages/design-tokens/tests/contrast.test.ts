/**
 * WCAG contrast checks for SchemaForge design tokens (T018, research R10, FR-091, VIII.1).
 *
 * Text pairs need ≥ 4.5:1 (WCAG 1.4.3); non-text UI such as focus rings and borders needs ≥ 3:1
 * (WCAG 1.4.11). Gold is reserved for dark surfaces and must never sit on a light one.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface Tokens {
  color: Record<string, Record<string, string>>;
  pairs: {
    text: Array<[string, string]>;
    nonText: Array<[string, string]>;
  };
}

const tokens = JSON.parse(
  readFileSync(new URL("../tokens.json", import.meta.url), "utf8"),
) as Tokens;

/** Resolves "group.name" or "{color.group.name}" references to a hex value. */
function hex(ref: string): string {
  const path = ref.replace(/^\{color\.|\}$/g, "").split(".");
  const [group, name] = path;
  const value = group && name ? tokens.color[group]?.[name] : undefined;
  if (!value) throw new Error(`Unknown color token: ${ref}`);
  return value.startsWith("{") ? hex(value) : value;
}

function luminance(color: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(hex(a)), luminance(hex(b))].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

const isLight = (ref: string) => luminance(hex(ref)) > 0.5;

describe("brand palette (SchemaForge reference)", () => {
  it.each([
    ["brand.navy", "#06234B"],
    ["brand.gold", "#F0B323"],
    ["brand.blue", "#0078A8"],
    ["brand.teal", "#078B87"],
    ["brand.amber", "#A36B00"],
    ["brand.background", "#F4F5F7"],
    ["text-safe.blue-text", "#006A94"],
    ["text-safe.teal-text", "#067A76"],
    ["text-safe.amber-text", "#8F5E00"],
    // Feature 006: the reference's card border and diagram canvas.
    ["neutral.card-border", "#E0E5EC"],
    ["neutral.diagram", "#EEF2F6"],
  ])("%s is %s", (ref, value) => {
    expect(hex(ref).toUpperCase()).toBe(value);
  });
});

describe("required text pairs meet 4.5:1", () => {
  it.each([
    ["brand.white", "brand.navy"],
    ["brand.gold", "brand.navy"],
    ["brand.navy", "brand.gold"],
    ["text-safe.blue-text", "brand.white"],
    ["text-safe.blue-text", "brand.background"],
    ["text-safe.teal-text", "brand.white"],
    ["text-safe.teal-text", "brand.background"],
    ["text-safe.amber-text", "brand.white"],
    ["text-safe.amber-text", "brand.background"],
  ])("%s on %s", (fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("required non-text pairs meet 3:1", () => {
  it.each([
    ["brand.teal", "brand.white"],
    ["brand.gold", "brand.navy"],
    ["brand.navy", "brand.background"],
  ])("%s on %s", (fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(3);
  });
});

describe("every declared pair in tokens.json", () => {
  it.each(tokens.pairs.text)("text %s on %s ≥ 4.5:1", (fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(tokens.pairs.nonText)("non-text %s on %s ≥ 3:1", (fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(3);
  });

  it("never pairs gold with a light surface", () => {
    const all = [...tokens.pairs.text, ...tokens.pairs.nonText];
    const goldOnLight = all.filter(
      ([fg, bg]) =>
        (hex(fg) === hex("brand.gold") && isLight(bg)) ||
        (hex(bg) === hex("brand.gold") && isLight(fg)),
    );
    expect(goldOnLight).toEqual([]);
  });
});
