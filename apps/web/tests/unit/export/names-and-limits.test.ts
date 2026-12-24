/** T007, T019 (feature 008; FR-022, FR-023): file names and PNG limits. */
import { describe, expect, it } from "vitest";
import { imageFileName, sanitizeSchemaName, schemaFileName } from "@/domain/export/fileName";
import { pngSize, pngTooLarge } from "@/domain/export/pngLimits";

describe("imageFileName", () => {
  it("uses the local file name without its extension", () => {
    expect(imageFileName({ kind: "local", fileName: "shop.schemaforge.json" }, "svg")).toBe(
      "shop.svg",
    );
    expect(imageFileName({ kind: "local", fileName: "Shop.JSON" }, "png")).toBe("Shop.png");
    expect(imageFileName({ kind: "local", fileName: null }, "png")).toBe("schema.png");
  });

  it("uses the project name, removing characters file systems refuse", () => {
    expect(imageFileName({ kind: "server", projectName: "Online Shop" }, "png")).toBe(
      "Online Shop.png",
    );
    expect(imageFileName({ kind: "server", projectName: "a/b:c*?\u0001" }, "svg")).toBe("abc.svg");
    expect(imageFileName({ kind: "server", projectName: " .. " }, "svg")).toBe("schema.svg");
  });
});

describe("sanitizeSchemaName (feature 017 FR-009)", () => {
  it.each([
    ["Shop: Orders/2026", "Shop Orders2026"],
    ['  a\\b"c<d>e|f?g*  ', "abcdefg"],
    ["\u0007tab\tname", "tabname"],
    ["name...", "name"],
    ['/:*?"<>|', "schema"],
    ["   ", "schema"],
    [null, "schema"],
  ])("%j → %j", (raw, expected) => {
    expect(sanitizeSchemaName(raw)).toBe(expected);
  });

  it("cuts to 100 characters and trims again", () => {
    expect(sanitizeSchemaName("x".repeat(150))).toHaveLength(100);
    expect(sanitizeSchemaName(`${"y".repeat(99)} z`)).toBe("y".repeat(99));
  });

  it("appends the right extension for every download kind", () => {
    const shop = { kind: "server", projectName: "Shop" } as const;
    for (const ext of ["schemaforge.json", "sql", "svg", "png", "openapi.json", "csv"])
      expect(schemaFileName(shop, ext)).toBe(`Shop.${ext}`);
    expect(schemaFileName({ kind: "local", fileName: null }, "csv")).toBe("schema.csv");
  });
});

describe("PNG limits", () => {
  it("rounds up and refuses more than 16,384 per side or 100 M pixels", () => {
    expect(pngSize({ width: 100.2, height: 50 }, 2)).toEqual({ width: 201, height: 100 });
    expect(pngTooLarge({ width: 16_384, height: 6_000 })).toBe(false);
    expect(pngTooLarge({ width: 16_385, height: 10 })).toBe(true);
    expect(pngTooLarge({ width: 12_000, height: 9_000 })).toBe(true);
  });
});
