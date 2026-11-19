import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCss, type Tokens } from "../scripts/build";

const tokens = JSON.parse(
  readFileSync(new URL("../tokens.json", import.meta.url), "utf8"),
) as Tokens;

describe("tokens.css build (T019)", () => {
  const css = buildCss(tokens);

  it("resets Tailwind's default palette so only token colors exist", () => {
    expect(css).toContain("@theme static {");
    expect(css).toContain("--color-*: initial;");
  });

  it("emits every raw token as --color-sf-<name>", () => {
    for (const [group, entries] of Object.entries(tokens.color)) {
      if (group === "semantic") continue;
      for (const [name, value] of Object.entries(entries)) {
        expect(css).toContain(`--color-sf-${name}: ${value.toUpperCase()};`);
      }
    }
  });

  it("emits semantic tokens as references to raw tokens", () => {
    expect(css).toContain("--color-header: var(--color-sf-navy);");
    expect(css).toContain("--color-focus-ring-on-dark: var(--color-sf-gold);");
    expect(css).toContain("--color-warning: var(--color-sf-amber-text);");
  });

  it("rejects malformed values and unresolvable references", () => {
    expect(() => buildCss({ color: { brand: { navy: "navy" } } })).toThrow(/#RRGGBB/);
    expect(() =>
      buildCss({ color: { brand: { navy: "#06234B" }, semantic: { x: "{color.brand.nope}" } } }),
    ).toThrow(/unresolvable/);
  });
});

describe("layout, radius, elevation and type tokens (feature 006, T003, FR-002)", () => {
  const css = buildCss(tokens);

  it("emits the layout sizes as spacing values (h-header, w-properties, …)", () => {
    expect(css).toContain("--spacing-header: 64px;");
    expect(css).toContain("--spacing-editor-bar: 48px;");
    expect(css).toContain("--spacing-tool-rail: 224px;");
    expect(css).toContain("--spacing-properties: 288px;");
  });

  it("emits the reference radii (rounded-input, rounded-card)", () => {
    expect(css).toContain("--radius-input: 8px;");
    expect(css).toContain("--radius-card: 12px;");
  });

  it("emits the elevation tokens (shadow-card, shadow-popover)", () => {
    expect(css).toMatch(/--shadow-card: [^;]+;/);
    expect(css).toMatch(/--shadow-popover: [^;]+;/);
  });

  it("emits the type scale (text-caption … text-display)", () => {
    for (const [name, size] of [
      ["caption", "12px"],
      ["body-sm", "14px"],
      ["body", "16px"],
      ["title", "18px"],
      ["heading", "24px"],
      ["display", "32px"],
    ]) {
      expect(css).toContain(`--text-${name}: ${size};`);
    }
  });

  it("has the reference card border and diagram canvas colors", () => {
    expect(css).toContain("--color-sf-card-border: #E0E5EC;");
    expect(css).toContain("--color-sf-diagram: #EEF2F6;");
    expect(css).toContain("--color-card-border: var(--color-sf-card-border);");
    expect(css).toContain("--color-diagram: var(--color-sf-diagram);");
  });

  it("rejects sizes that aren't pixel lengths", () => {
    expect(() => buildCss({ color: {}, size: { header: "tall" } })).toThrow(/px/);
    expect(() => buildCss({ color: {}, radius: { card: "12" } })).toThrow(/px/);
    expect(() => buildCss({ color: {}, text: { body: "1rem" } })).toThrow(/px/);
  });
});
