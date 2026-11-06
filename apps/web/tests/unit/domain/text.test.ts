/** T054a — ASCII-only trimming (contracts/validation-rules.md "Trimming"). */
import { describe, expect, it } from "vitest";
import { isBlankAscii, trimAscii } from "@/domain/text";

describe("trimAscii", () => {
  it("strips leading and trailing space, tab, newline, and carriage return", () => {
    expect(trimAscii(" \t\r\n name \n\t ")).toBe("name");
    expect(trimAscii("a b")).toBe("a b");
    expect(trimAscii("")).toBe("");
  });

  it.each([
    ["U+FEFF (BOM)", "\uFEFF"],
    ["U+0085 (NEL)", "\u0085"],
    ["U+001C", "\u001C"],
    ["U+001F", "\u001F"],
    ["U+00A0 (no-break space)", "\u00A0"],
    ["U+2003 (em space)", "\u2003"],
    ["U+000B (vertical tab)", "\u000B"],
    ["U+000C (form feed)", "\u000C"],
  ])("keeps %s, which String.prototype.trim and Python str.strip disagree on", (_label, ch) => {
    expect(trimAscii(`${ch}x${ch}`)).toBe(`${ch}x${ch}`);
  });

  it("is linear on long input", () => {
    const start = performance.now();
    trimAscii(`${" ".repeat(50_000)}x${" ".repeat(50_000)}`);
    expect(performance.now() - start).toBeLessThan(50);
  });
});

describe("isBlankAscii", () => {
  it("is true only for empty or ASCII-whitespace-only text", () => {
    expect(isBlankAscii("")).toBe(true);
    expect(isBlankAscii(" \t\r\n")).toBe(true);
    expect(isBlankAscii("\uFEFF")).toBe(false);
    expect(isBlankAscii("\u00A0")).toBe(false);
    expect(isBlankAscii(" a ")).toBe(false);
  });
});
