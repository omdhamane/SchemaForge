/**
 * "Export image" state and run (feature 008; FR-001 – FR-004, FR-015, FR-016, FR-021 – FR-023,
 * FR-041; contracts/export-ui.md §2). Builds the scene from the model as it is when the user
 * confirms, renders SVG or PNG, and hands the file to the browser. Nothing leaves the browser.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import { EXPORT_COLORS } from "@/domain/export/colors";
import { imageBaseName, imageFileName, type ImageSource } from "@/domain/export/fileName";
import { pngSize, pngTooLarge } from "@/domain/export/pngLimits";
import { buildScene, type Measure, type Scene, type SceneArea } from "@/domain/export/scene";
import { writeSvg } from "@/domain/export/svg";
import type { Model } from "@/domain/model";
import { loadExportOptions, saveExportOptions, type ExportOptions } from "./options";
import type { CanvasView } from "./view";

export interface ExportPreview {
  fileName: string;
  /** Output size in pixels (PNG: at the chosen scale; SVG: its nominal size). */
  size: { width: number; height: number };
  tooLarge: boolean;
  /** Tables drawn in the chosen area. */
  tables: number;
  empty: boolean;
}

export interface ExportState {
  open: boolean;
  options: ExportOptions;
  status: "idle" | "exporting" | "error";
  error: string | null;
  announcement: string;
  announceId: number;
  /** Where focus goes when the dialog closes (the control that was focused when it opened). */
  returnFocus: HTMLElement | null;
  openDialog(): void;
  close(): void;
  setOptions(change: Partial<ExportOptions>): void;
  /** What the current options would produce (for the dialog's size and name line). */
  preview(): ExportPreview;
  /** Exports with the current options; true when the file was handed to the browser. */
  run(): Promise<boolean>;
}

export type ExportStore = StoreApi<ExportState>;

export interface ExportDeps {
  model(): Model;
  source(): ImageSource;
  view(): CanvasView | null;
  measure(): Promise<Measure>;
  renderPng(scene: Scene, options: Pick<ExportOptions, "scale" | "background">): Promise<Blob>;
  download(blob: Blob, fileName: string): void;
  storage?: Storage | undefined;
}

const AREA_LABEL = { whole: "whole diagram", view: "current view" } as const;

export function createExportStore(deps: ExportDeps): ExportStore {
  const areaOf = (options: ExportOptions): SceneArea => {
    const view = options.area === "view" ? deps.view() : null;
    return view ? { kind: "view", ...view } : { kind: "whole" };
  };
  const sceneFor = (model: Model, options: ExportOptions, measure: Measure) =>
    buildScene({
      model,
      area: areaOf(options),
      title: `${imageBaseName(deps.source())} — SchemaForge diagram`,
      colors: EXPORT_COLORS,
      measure,
    });

  return createStore<ExportState>()((set, get) => ({
    open: false,
    options: loadExportOptions(deps.storage),
    status: "idle",
    error: null,
    announcement: "",
    announceId: 0,
    returnFocus: null,

    openDialog: () => {
      const active = globalThis.document?.activeElement;
      set({
        open: true,
        status: "idle",
        error: null,
        options: loadExportOptions(deps.storage),
        returnFocus: active instanceof HTMLElement && active !== document.body ? active : null,
      });
    },
    close: () => set({ open: false, status: "idle", error: null }),
    setOptions: (change) => {
      const options = { ...get().options, ...change };
      saveExportOptions(options, deps.storage);
      set({ options, error: null, status: "idle" });
    },

    preview() {
      const { options } = get();
      const model = deps.model();
      // Text widths don't change the area or the size, so a zero measurer is enough here.
      const scene = sceneFor(model, options, () => 0);
      const size =
        options.format === "png"
          ? pngSize(scene.pixelSize, options.scale)
          : { width: Math.ceil(scene.pixelSize.width), height: Math.ceil(scene.pixelSize.height) };
      return {
        fileName: imageFileName(deps.source(), options.format),
        size,
        tooLarge: options.format === "png" && pngTooLarge(size),
        tables: scene.tables.length,
        empty: model.schema.tables.length === 0,
      };
    },

    async run() {
      const { options, status } = get();
      if (status === "exporting") return false;
      const preview = get().preview();
      if (preview.empty || preview.tooLarge) return false;
      // The model as it is now; later edits don't change this export.
      const model = deps.model();
      set({ status: "exporting", error: null });
      try {
        const scene = sceneFor(model, options, await deps.measure());
        const blob =
          options.format === "svg"
            ? new Blob([writeSvg(scene)], { type: "image/svg+xml;charset=utf-8" })
            : await deps.renderPng(scene, options);
        deps.download(blob, preview.fileName);
        set({
          open: false,
          status: "idle",
          announcement: `Exported ${preview.fileName} (${options.format.toUpperCase()}, ${AREA_LABEL[options.area]}).`,
          announceId: get().announceId + 1,
        });
        return true;
      } catch (error) {
        console.error(error);
        set({ status: "error", error: "The image couldn't be exported." });
        return false;
      }
    },
  }));
}
