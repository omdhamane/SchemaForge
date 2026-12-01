/** T011 (feature 008, FR-003): remembered export options. */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXPORT_OPTIONS,
  EXPORT_OPTIONS_KEY,
  loadExportOptions,
  saveExportOptions,
} from "@/app/export/options";

function storage(initial: Record<string, string> = {}, failing = false): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => {
      if (failing) throw new Error("denied");
      return data.get(k) ?? null;
    },
    key: () => null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => {
      if (failing) throw new Error("quota");
      data.set(k, v);
    },
  };
}

describe("export options", () => {
  it("defaults to SVG, whole diagram, 1x, white", () => {
    expect(loadExportOptions(storage())).toEqual(DEFAULT_EXPORT_OPTIONS);
    expect(DEFAULT_EXPORT_OPTIONS).toEqual({
      format: "svg",
      area: "whole",
      scale: 1,
      background: "white",
    });
  });

  it("round-trips, and falls back field by field on unknown values", () => {
    const s = storage();
    saveExportOptions({ format: "png", area: "view", scale: 2, background: "transparent" }, s);
    expect(loadExportOptions(s)).toEqual({
      format: "png",
      area: "view",
      scale: 2,
      background: "transparent",
    });
    const odd = storage({ [EXPORT_OPTIONS_KEY]: '{"format":"pdf","scale":3,"area":"view"}' });
    expect(loadExportOptions(odd)).toEqual({ ...DEFAULT_EXPORT_OPTIONS, area: "view" });
    expect(loadExportOptions(storage({ [EXPORT_OPTIONS_KEY]: "{not json" }))).toEqual(
      DEFAULT_EXPORT_OPTIONS,
    );
  });

  it("ignores storage errors", () => {
    const s = storage({}, true);
    expect(loadExportOptions(s)).toEqual(DEFAULT_EXPORT_OPTIONS);
    expect(() => saveExportOptions(DEFAULT_EXPORT_OPTIONS, s)).not.toThrow();
  });
});
