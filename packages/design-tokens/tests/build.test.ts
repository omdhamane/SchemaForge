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
