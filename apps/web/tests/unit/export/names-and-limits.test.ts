/** T007, T019 (feature 008; FR-022, FR-023): file names and PNG limits. */
import { describe, expect, it } from "vitest";
import { imageFileName } from "@/domain/export/fileName";
import { pngSize, pngTooLarge } from "@/domain/export/pngLimits";

describe("imageFileName", () => {
  it("uses the local file name without its extension", () => {
    expect(imageFileName({ kind: "local", fileName: "shop.schemaforge.json" }, "svg")).toBe(
      "shop.svg",
    );
    expect(imageFileName({ kind: "local", fileName: "Shop.JSON" }, "png")).toBe("Shop.png");
    expect(imageFileName({ kind: "local", fileName: null }, "png")).toBe("untitled.png");
  });

  it("uses the project name, replacing characters file systems refuse", () => {
    expect(imageFileName({ kind: "server", projectName: "Online Shop" }, "png")).toBe(
      "Online Shop.png",
    );
    expect(imageFileName({ kind: "server", projectName: "a/b:c*?\u0001" }, "svg")).toBe(
      "a_b_c___.svg",
    );
    expect(imageFileName({ kind: "server", projectName: " .. " }, "svg")).toBe("untitled.svg");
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
