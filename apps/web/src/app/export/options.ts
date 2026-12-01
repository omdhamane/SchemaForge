/**
 * Export options, remembered per browser (feature 008, FR-003; data-model "Export options").
 * An unreadable value falls back to the defaults field by field; storage errors (private mode,
 * quota, disabled storage) are ignored, so the export always works.
 */
export interface ExportOptions {
  format: "svg" | "png";
  area: "whole" | "view";
  scale: 1 | 2;
  background: "white" | "transparent";
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  format: "svg",
  area: "whole",
  scale: 1,
  background: "white",
};

export const EXPORT_OPTIONS_KEY = "sf.export.options.v1";

function pick<T>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function loadExportOptions(
  storage: Storage | undefined = globalThis.localStorage,
): ExportOptions {
  let raw: unknown;
  try {
    raw = JSON.parse(storage?.getItem(EXPORT_OPTIONS_KEY) ?? "null");
  } catch {
    raw = null;
  }
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_EXPORT_OPTIONS;
  return {
    format: pick(o.format, ["svg", "png"] as const, d.format),
    area: pick(o.area, ["whole", "view"] as const, d.area),
    scale: pick(o.scale, [1, 2] as const, d.scale),
    background: pick(o.background, ["white", "transparent"] as const, d.background),
  };
}

export function saveExportOptions(
  options: ExportOptions,
  storage: Storage | undefined = globalThis.localStorage,
): void {
  try {
    storage?.setItem(EXPORT_OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Not remembered this time; the export itself is unaffected.
  }
}
