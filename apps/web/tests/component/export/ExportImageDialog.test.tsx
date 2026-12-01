/**
 * T017, T027 (feature 008; FR-002 – FR-004, FR-022, FR-023, FR-041): the "Export image" dialog
 * and its store, with fake rendering and download.
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createExportStore, type ExportDeps } from "@/app/export/store";
import { createEditorStore, EditorStoreProvider } from "@/app/store";
import { ExportImageDialog } from "@/components/dialogs/ExportImageDialog";
import type { ImageSource } from "@/domain/export/fileName";
import { emptyModel, type Model } from "@/domain/model";
import { startModel } from "../../support/historySteps";

/** In-memory Storage, so remembered options can be checked. */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, v),
  };
}

function setup({
  model = startModel(),
  source = { kind: "local", fileName: "shop.schemaforge.json" } as ImageSource,
  storage = memoryStorage(),
  deps = {} as Partial<ExportDeps>,
} = {}) {
  const editor = createEditorStore();
  editor.getState().load(model);
  const download = vi.fn();
  const renderPng = vi.fn(async () => new Blob(["png"], { type: "image/png" }));
  const store = createExportStore({
    model: () => editor.getState().model,
    source: () => source,
    view: () => null,
    measure: async () => (text: string) => text.length * 7,
    renderPng,
    download,
    storage,
    ...deps,
  });
  render(
    <EditorStoreProvider store={editor}>
      <ExportImageDialog store={store} />
    </EditorStoreProvider>,
  );
  act(() => store.getState().openDialog());
  return { store, download, renderPng, storage };
}

const dialog = () => screen.getByRole("dialog", { name: "Export image" });

describe("ExportImageDialog", () => {
  it("defaults to SVG of the whole diagram, focused, with the file name; PNG options hidden", () => {
    setup();
    expect(within(dialog()).getByRole("radio", { name: /^SVG/ })).toBeChecked();
    expect(within(dialog()).getByRole("radio", { name: /^SVG/ })).toHaveFocus();
    expect(within(dialog()).getByRole("radio", { name: "Whole diagram" })).toBeChecked();
    expect(within(dialog()).queryByRole("radio", { name: "2x" })).toBeNull();
    expect(within(dialog()).getByTestId("export-summary")).toHaveTextContent("Scalable · shop.svg");
  });

  it("exports SVG: downloads an SVG blob, closes and announces", async () => {
    const { download } = setup();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Export" }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    const [blob, name] = download.mock.calls[0] as [Blob, string];
    expect(name).toBe("shop.svg");
    expect(blob.type).toBe("image/svg+xml;charset=utf-8");
    expect(await blob.text()).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("export-announcement")).toHaveTextContent(
      "Exported shop.svg (SVG, whole diagram).",
    );
  });

  it("PNG: shows scale and background, the pixel size, and renders with them", async () => {
    const { renderPng, download } = setup();
    await userEvent.click(within(dialog()).getByRole("radio", { name: /^PNG/ }));
    await userEvent.click(within(dialog()).getByRole("radio", { name: "2x" }));
    await userEvent.click(within(dialog()).getByRole("radio", { name: "Transparent" }));
    expect(within(dialog()).getByTestId("export-summary")).toHaveTextContent(
      /\d+ × \d+ px · shop\.png/,
    );
    await userEvent.click(within(dialog()).getByRole("button", { name: "Export" }));
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), "shop.png"));
    expect(renderPng).toHaveBeenCalledWith(expect.anything(), {
      format: "png",
      area: "whole",
      scale: 2,
      background: "transparent",
    });
  });

  it("an empty model offers no Export", () => {
    setup({ model: emptyModel() });
    expect(within(dialog()).getByText(/nothing to export yet/)).toBeInTheDocument();
    expect(within(dialog()).queryByRole("button", { name: "Export" })).toBeNull();
    // The footer's Close (the dialog's ✕ button is also named "Close").
    expect(document.activeElement).toHaveTextContent(/^Close$/);
  });

  it("a PNG over the limit is refused with an alert, nothing is rendered", async () => {
    const model = startModel();
    const far: Model = {
      ...model,
      layout: {
        ...model.layout,
        tables: Object.fromEntries(
          Object.keys(model.layout.tables).map((id, i) => [id, { x: i * 20_000, y: 0 }]),
        ),
      },
    };
    const { renderPng } = setup({ model: far });
    await userEvent.click(within(dialog()).getByRole("radio", { name: /^PNG/ }));
    expect(within(dialog()).getByRole("alert")).toHaveTextContent("more than browsers can draw");
    const button = within(dialog()).getByRole("button", { name: "Export" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(button);
    expect(renderPng).not.toHaveBeenCalled();
  });

  it("a failure keeps the dialog open with an alert", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    setup({
      deps: { renderPng: vi.fn(async () => Promise.reject(new Error("boom"))) },
    });
    await userEvent.click(within(dialog()).getByRole("radio", { name: /^PNG/ }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Export" }));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent(
      "The image couldn't be exported.",
    );
    error.mockRestore();
  });

  it("names a server project's file after the project, safely (FR-023)", () => {
    setup({ source: { kind: "server", projectName: "a/b:c" } });
    expect(within(dialog()).getByTestId("export-summary")).toHaveTextContent("a_b_c.svg");
  });

  it("remembers the options for the next time (FR-003)", async () => {
    const { store, storage } = setup();
    await userEvent.click(within(dialog()).getByRole("radio", { name: /^PNG/ }));
    await userEvent.click(within(dialog()).getByRole("radio", { name: "Current view" }));
    act(() => store.getState().close());
    act(() => store.getState().openDialog());
    expect(within(dialog()).getByRole("radio", { name: /^PNG/ })).toBeChecked();
    expect(within(dialog()).getByRole("radio", { name: "Current view" })).toBeChecked();
    expect(JSON.parse(storage.getItem("sf.export.options.v1")!)).toMatchObject({
      format: "png",
      area: "view",
    });
  });
});
