/**
 * T071 — file service and file actions (FR-080, FR-084, FR-085, FR-087, research R8).
 * The File System Access pickers are mocked; the fallback uses real DOM elements.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFallbackFileService } from "@/app/fileService/fallback";
import {
  createFileService,
  FILE_EXTENSION,
  FILE_TYPES,
  isValidPickerExtension,
  type FileService,
} from "@/app/fileService/fileService";
import { createFsAccessFileService } from "@/app/fileService/fsAccess";
import { createFileActions, registerFileCommands } from "@/app/registerFileCommands";
import { createUnsavedGuard } from "@/app/unsavedGuard";
import { createCommandRegistry } from "@/app/commands";
import { createEditorStore, selectIsDirty, type EditorStore } from "@/app/store";
import { createUiStore, type UiStore } from "@/app/ui";
import { defineCommand } from "@/domain/commands/core";
import { createTable } from "@/domain/commands/tableCommands";
import { emptyModel } from "@/domain/model";
import { serialize } from "@/domain/serialization/serialize";
import { createValidationEngine } from "@/domain/validation/engine";
import { testContext } from "../../support/domain";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A fake FileSystemFileHandle that records what is written to it. */
function fakeHandle(name: string, initial = "") {
  const handle = {
    name,
    contents: initial,
    writes: 0,
    async getFile() {
      const data = encoder.encode(handle.contents);
      return { name, size: data.byteLength, arrayBuffer: async () => data.buffer };
    },
    async createWritable() {
      let buffer = "";
      return {
        write: async (chunk: string | Blob) => {
          buffer += typeof chunk === "string" ? chunk : await chunk.text();
        },
        close: async () => {
          handle.contents = buffer;
          handle.writes++;
        },
      };
    },
  };
  return handle;
}

const abort = () => Object.assign(new Error("The user aborted a request."), { name: "AbortError" });

describe("createFileService (feature detection)", () => {
  it("uses the File System Access API when both pickers exist, else the fallback", () => {
    const win = {
      showOpenFilePicker: vi.fn(),
      showSaveFilePicker: vi.fn(),
      document,
    } as unknown as Window;
    expect(createFileService(win).kind).toBe("fs-access");
    expect(createFileService({ document } as unknown as Window).kind).toBe("fallback");
  });
});

describe("File System Access service", () => {
  it("Save prompts the first time, then rewrites the same file; Save As always prompts", async () => {
    const first = fakeHandle(`model${FILE_EXTENSION}`);
    const second = fakeHandle(`copy${FILE_EXTENSION}`);
    const showSaveFilePicker = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const service = createFsAccessFileService({
      showSaveFilePicker,
      showOpenFilePicker: vi.fn(),
    } as unknown as Window);

    expect(
      await service.save("A\n", { saveAs: false, suggestedName: `untitled${FILE_EXTENSION}` }),
    ).toEqual({ name: first.name });
    expect(await service.save("B\n", { saveAs: false, suggestedName: "ignored" })).toEqual({
      name: first.name,
    });
    expect(showSaveFilePicker).toHaveBeenCalledTimes(1);
    expect(first.contents).toBe("B\n");
    expect(first.writes).toBe(2);

    await service.save("C\n", { saveAs: true, suggestedName: first.name });
    expect(showSaveFilePicker).toHaveBeenCalledTimes(2);
    expect(second.contents).toBe("C\n");
    expect(service.currentName).toBe(second.name);
  });

  it("suggests a .schemaforge.json name and file type", async () => {
    const showSaveFilePicker = vi.fn().mockResolvedValue(fakeHandle("x.schemaforge.json"));
    const service = createFsAccessFileService({
      showSaveFilePicker,
      showOpenFilePicker: vi.fn(),
    } as unknown as Window);
    await service.save("{}\n", { saveAs: false, suggestedName: "untitled.schemaforge.json" });
    const options = showSaveFilePicker.mock.calls[0]?.[0] as {
      suggestedName: string;
      types: Array<{ accept: Record<string, string[]> }>;
    };
    expect(options.suggestedName).toBe("untitled.schemaforge.json");
    expect(options.suggestedName.endsWith(FILE_EXTENSION)).toBe(true);
    expect(options.types).toBe(FILE_TYPES);
  });

  it("opens a file, reports its size before reading, and remembers its handle for Save", async () => {
    const handle = fakeHandle("shop.schemaforge.json", "{}\n");
    const showOpenFilePicker = vi.fn().mockResolvedValue([handle]);
    const showSaveFilePicker = vi.fn();
    const service = createFsAccessFileService({
      showOpenFilePicker,
      showSaveFilePicker,
    } as unknown as Window);
    const opened = await service.open();
    expect(opened).toMatchObject({ name: "shop.schemaforge.json", size: 3 });
    expect(decoder.decode(await opened!.read())).toBe("{}\n");
    await service.save("X\n", { saveAs: false, suggestedName: "n" });
    expect(showSaveFilePicker).not.toHaveBeenCalled();
    expect(handle.contents).toBe("X\n");
  });

  it("returns null when the user cancels a picker", async () => {
    const service = createFsAccessFileService({
      showOpenFilePicker: vi.fn().mockRejectedValue(abort()),
      showSaveFilePicker: vi.fn().mockRejectedValue(abort()),
    } as unknown as Window);
    expect(await service.open()).toBeNull();
    expect(await service.save("x", { saveAs: false, suggestedName: "n" })).toBeNull();
  });

  it("forget() drops the handle so the next Save prompts again (new model)", async () => {
    const showSaveFilePicker = vi.fn().mockResolvedValue(fakeHandle("a.schemaforge.json"));
    const service = createFsAccessFileService({
      showSaveFilePicker,
      showOpenFilePicker: vi.fn(),
    } as unknown as Window);
    await service.save("1", { saveAs: false, suggestedName: "a" });
    service.forget();
    expect(service.currentName).toBeNull();
    await service.save("2", { saveAs: false, suggestedName: "a" });
    expect(showSaveFilePicker).toHaveBeenCalledTimes(2);
  });
});

describe("fallback service", () => {
  afterEach(() => vi.restoreAllMocks());

  it("saves by downloading a Blob through a temporary <a download> link", async () => {
    const createObjectURL = vi.fn(() => "blob:fake");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const clicks: Array<{ download: string; href: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicks.push({ download: this.download, href: this.href });
    });
    const service = createFallbackFileService(document);
    expect(
      await service.save("{}\n", { saveAs: false, suggestedName: "shop.schemaforge.json" }),
    ).toEqual({ name: "shop.schemaforge.json" });
    expect(clicks).toEqual([{ download: "shop.schemaforge.json", href: "blob:fake" }]);
    const blob = (createObjectURL.mock.calls[0] as unknown as [Blob])[0];
    expect(await blob.text()).toBe("{}\n");
    expect(blob.type).toBe("application/json");
    expect(document.querySelector("a[download]")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("opens through a temporary <input type=file> accepting .schemaforge.json and .json", async () => {
    let seen: { type: string; accept: string } | undefined;
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (
      this: HTMLInputElement,
    ) {
      seen = { type: this.type, accept: this.accept };
      const file = new File(["{}\n"], "shop.schemaforge.json", { type: "application/json" });
      Object.defineProperty(this, "files", { value: [file] });
      this.dispatchEvent(new Event("change"));
    });
    const opened = await createFallbackFileService(document).open();
    expect(seen?.type).toBe("file");
    expect(seen?.accept).toContain(".schemaforge.json");
    expect(opened).toMatchObject({ name: "shop.schemaforge.json", size: 3 });
    expect(decoder.decode(await opened!.read())).toBe("{}\n");
  });

  it("returns null when the file dialog is cancelled", async () => {
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (
      this: HTMLInputElement,
    ) {
      this.dispatchEvent(new Event("cancel"));
    });
    expect(await createFallbackFileService(document).open()).toBeNull();
  });
});

describe("file actions", () => {
  let editor: EditorStore;
  let ui: UiStore;
  /** A fake service whose currentName tests may set (it is read-only on the real interface). */
  let files: Omit<FileService, "currentName"> & {
    currentName: string | null;
    saved: string[];
    next: { name: string; text: string } | null;
  };

  beforeEach(() => {
    editor = createEditorStore({ ids: testContext().ids, engine: createValidationEngine() });
    ui = createUiStore();
    files = {
      kind: "fallback",
      currentName: null,
      saved: [],
      next: null,
      async open() {
        const next = files.next;
        if (!next) return null;
        const data = encoder.encode(next.text);
        return { name: next.name, size: data.byteLength, read: async () => data };
      },
      async save(text, options) {
        files.saved.push(text);
        files.currentName =
          options.saveAs || !files.currentName ? options.suggestedName : files.currentName;
        return { name: files.currentName };
      },
      forget() {
        files.currentName = null;
      },
    };
  });

  const actions = (confirm = true) =>
    createFileActions({ editor, ui, files, confirmDiscard: async () => confirm });

  it("saves the canonical serialization and clears the dirty state (FR-080, FR-085)", async () => {
    editor.getState().dispatch(createTable({ name: "customer" }));
    expect(selectIsDirty(editor.getState())).toBe(true);
    await actions().save(false);
    expect(files.saved).toEqual([serialize(editor.getState().model)]);
    expect(selectIsDirty(editor.getState())).toBe(false);
    expect(ui.getState().fileName).toBe("untitled.schemaforge.json");
  });

  it("does not mark the model saved when the user cancels saving", async () => {
    editor.getState().dispatch(createTable({ name: "customer" }));
    files.save = async () => null;
    await actions().save(false);
    expect(selectIsDirty(editor.getState())).toBe(true);
  });

  it("opens a valid file: replaces the model, is clean, and remembers the name", async () => {
    const other = createEditorStore({ ids: testContext(9).ids, engine: createValidationEngine() });
    other.getState().dispatch(createTable({ name: "invoice" }));
    files.next = { name: "billing.schemaforge.json", text: serialize(other.getState().model) };
    await actions().open();
    expect(editor.getState().model.schema.tables.map((t) => t.name)).toEqual(["invoice"]);
    expect(selectIsDirty(editor.getState())).toBe(false);
    expect(ui.getState().fileName).toBe("billing.schemaforge.json");
    expect(editor.getState().loadId).toBeGreaterThan(0);
  });

  it("a failed open shows an alert and leaves the current model untouched (FR-084)", async () => {
    editor.getState().dispatch(createTable({ name: "customer" }));
    const before = editor.getState();
    files.next = { name: "broken.json", text: '{"formatVersion": 2}' };
    await actions().open();
    expect(ui.getState().alert).toMatchObject({ title: "Cannot open broken.json" });
    expect(ui.getState().alert?.message).toMatch(/version 2/);
    expect(editor.getState().model).toBe(before.model);
    expect(editor.getState().revision).toBe(before.revision);
  });

  it("refuses an oversized file without reading it", async () => {
    const read = vi.fn();
    files.open = async () => ({ name: "huge.json", size: 11 * 1024 * 1024, read });
    await actions().open();
    expect(read).not.toHaveBeenCalled();
    expect(ui.getState().alert?.message).toMatch(/larger than 10 MB/);
  });

  it("asks before discarding unsaved changes, and stops if the user declines", async () => {
    editor.getState().dispatch(createTable({ name: "customer" }));
    const confirmDiscard = vi.fn(async () => false);
    const a = createFileActions({ editor, ui, files, confirmDiscard });
    await a.newModel();
    await a.open();
    expect(confirmDiscard).toHaveBeenCalledTimes(2);
    expect(editor.getState().model.schema.tables).toHaveLength(1);
  });

  it("new model starts empty, clean, and untitled (FR-002)", async () => {
    editor.getState().dispatch(createTable({ name: "customer" }));
    files.currentName = "old.schemaforge.json";
    ui.getState().setFileName("old.schemaforge.json");
    await actions(true).newModel();
    expect(editor.getState().model).toEqual(emptyModel());
    expect(selectIsDirty(editor.getState())).toBe(false);
    expect(files.currentName).toBeNull();
    expect(ui.getState().fileName).toBeNull();
  });

  it("view-only changes never make the model dirty, so the guard never asks (FR-087)", async () => {
    const pan = defineCommand(
      "view.pan",
      (m) => ({
        ok: true,
        model: { ...m, layout: { ...m.layout, viewport: { ...m.layout.viewport, x: 50 } } },
      }),
      { viewOnly: true },
    );
    editor.getState().dispatch(pan);
    expect(selectIsDirty(editor.getState())).toBe(false);
    const askDiscard = vi.spyOn(ui.getState(), "askDiscard");
    const guard = createUnsavedGuard(editor, ui);
    await createFileActions({ editor, ui, files, confirmDiscard: guard.confirmDiscard }).newModel();
    expect(askDiscard).not.toHaveBeenCalled();
  });
});

describe("unsaved-change guard (T076)", () => {
  let editor: EditorStore;
  let ui: UiStore;
  beforeEach(() => {
    editor = createEditorStore({ ids: testContext().ids, engine: createValidationEngine() });
    ui = createUiStore();
  });

  it("asks only when there are unsaved changes, and returns the user's answer", async () => {
    const guard = createUnsavedGuard(editor, ui);
    expect(await guard.confirmDiscard()).toBe(true);
    editor.getState().dispatch(createTable({ name: "draft" }));
    const answer = guard.confirmDiscard();
    expect(ui.getState().unsaved).not.toBeNull();
    ui.getState().answerDiscard(false);
    expect(await answer).toBe(false);
    expect(ui.getState().unsaved).toBeNull();
    const second = guard.confirmDiscard();
    ui.getState().answerDiscard(true);
    expect(await second).toBe(true);
  });

  it("a newer question cancels a pending one", async () => {
    editor.getState().dispatch(createTable({ name: "draft" }));
    const guard = createUnsavedGuard(editor, ui);
    const first = guard.confirmDiscard();
    const second = guard.confirmDiscard();
    expect(await first).toBe(false);
    ui.getState().answerDiscard(true);
    expect(await second).toBe(true);
  });

  it("makes the browser confirm closing the page only while dirty (beforeunload)", () => {
    const guard = createUnsavedGuard(editor, ui);
    const remove = guard.installBeforeUnload(window);
    const fire = () => {
      const event = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(fire()).toBe(false);
    editor.getState().dispatch(createTable({ name: "draft" }));
    expect(fire()).toBe(true);
    editor.getState().markSaved();
    expect(fire()).toBe(false);
    remove();
    editor.getState().dispatch(createTable({ name: "more" }));
    expect(fire()).toBe(false);
  });
});

describe("picker file types (bug picker-extension-too-long)", () => {
  // Chrome rejects the whole picker call when an accept extension breaks its rule: a leading
  // dot, at most 16 characters, only [A-Za-z0-9+.]. ".schemaforge.json" is 17 characters.
  it("has only accept extensions Chrome allows", () => {
    const extensions = FILE_TYPES.flatMap((type) => Object.values(type.accept).flat());
    expect(extensions.length).toBeGreaterThan(0);
    for (const extension of extensions) {
      expect(isValidPickerExtension(extension), extension).toBe(true);
    }
  });

  it("still lets SchemaForge files be picked (they end in .json)", () => {
    const extensions = FILE_TYPES.flatMap((type) => Object.values(type.accept).flat());
    expect(extensions).toContain(".json");
  });

  it.each([
    [".json", true],
    [".a", true],
    [".tar.gz", true],
    [".c++", true],
    [".abcdefghijklmno", true], // 16 characters
    [".abcdefghijklmnop", false], // 17 characters
    [".schemaforge.json", false],
    ["json", false],
    [".", false],
    [".js on", false],
    [".json!", false],
    [".jsön", false],
  ])("isValidPickerExtension(%j) is %s", (extension, valid) => {
    expect(isValidPickerExtension(extension)).toBe(valid);
  });
});

describe("file commands (T077)", () => {
  it("register model.new/open/save/saveAs with their shortcuts and run the actions", async () => {
    const registry = createCommandRegistry();
    const calls: string[] = [];
    const off = registerFileCommands(registry, {
      newModel: async () => void calls.push("new"),
      open: async () => void calls.push("open"),
      save: async (saveAs) => void calls.push(saveAs ? "saveAs" : "save"),
    });
    expect(registry.list().map((c) => [c.id, c.shortcuts])).toEqual([
      ["model.new", ["Mod+Alt+N"]],
      ["model.open", ["Mod+O"]],
      ["model.save", ["Mod+S"]],
      ["model.saveAs", ["Mod+Shift+S"]],
    ]);
    for (const id of ["model.new", "model.open", "model.save", "model.saveAs"] as const)
      registry.run(id);
    await Promise.resolve();
    expect(calls).toEqual(["new", "open", "save", "saveAs"]);
    off();
    expect(registry.list()).toEqual([]);
  });

  it("logs instead of throwing when an action fails", async () => {
    const registry = createCommandRegistry();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    registerFileCommands(registry, {
      newModel: async () => Promise.reject(new Error("boom")),
      open: async () => {},
      save: async () => {},
    });
    registry.run("model.new");
    await new Promise((r) => setTimeout(r, 0));
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  // Bug picker-extension-too-long: a failing picker was only visible in the console.
  it.each([
    ["model.new", "Couldn't create a new model"],
    ["model.open", "Couldn't open a file"],
    ["model.save", "Couldn't save"],
    ["model.saveAs", "Couldn't save"],
  ] as const)("shows an unexpected %s failure in the message dialog", async (id, title) => {
    const registry = createCommandRegistry();
    const ui = createUiStore();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = async () =>
      Promise.reject(new TypeError("Extension '.schemaforge.json' cannot be longer than 16"));
    registerFileCommands(registry, { newModel: boom, open: boom, save: boom }, ui);
    registry.run(id);
    await new Promise((r) => setTimeout(r, 0));
    expect(ui.getState().alert).toEqual({
      title,
      message: "Extension '.schemaforge.json' cannot be longer than 16",
    });
    expect(error).toHaveBeenCalled(); // still logged for diagnostics
    error.mockRestore();
  });

  it("does not show a dialog when the user cancels a picker (AbortError)", async () => {
    const registry = createCommandRegistry();
    const ui = createUiStore();
    const abort = async () =>
      Promise.reject(new DOMException("The user aborted a request.", "AbortError"));
    registerFileCommands(registry, { newModel: abort, open: abort, save: abort }, ui);
    for (const id of ["model.new", "model.open", "model.save", "model.saveAs"] as const)
      registry.run(id);
    await new Promise((r) => setTimeout(r, 0));
    expect(ui.getState().alert).toBeNull();
  });

  it("shows a generic message when the failure has none", async () => {
    const registry = createCommandRegistry();
    const ui = createUiStore();
    vi.spyOn(console, "error").mockImplementation(() => {});
    registerFileCommands(
      registry,
      { newModel: async () => {}, open: async () => Promise.reject("nope"), save: async () => {} },
      ui,
    );
    registry.run("model.open");
    await new Promise((r) => setTimeout(r, 0));
    expect(ui.getState().alert).toEqual({
      title: "Couldn't open a file",
      message: "Something went wrong. Try again.",
    });
    vi.restoreAllMocks();
  });
});
