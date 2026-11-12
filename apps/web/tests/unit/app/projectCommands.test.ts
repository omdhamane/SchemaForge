/**
 * T070, T073, T087 (FR-015, FR-021, FR-025, FR-053, US6): Save, Save to file, New and Open with a
 * server project, the read-only rule of an archived project, and the unsaved-changes guard.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCommandRegistry } from "@/app/commands";
import type { FileService } from "@/app/fileService/fileService";
import type { Autosave } from "@/app/projects/autosaveController";
import { createDocumentSourceStore, type DocumentSourceStore } from "@/app/projects/documentSource";
import type { FileActions } from "@/app/registerFileCommands";
import {
  createProjectAwareFileActions,
  registerProjectCommands,
} from "@/app/registerProjectCommands";
import { createEditorStore, selectIsDirty, type EditorStore } from "@/app/store";
import { createUiStore } from "@/app/ui";
import { createUnsavedGuard } from "@/app/unsavedGuard";
import { createTable } from "@/domain/commands/tableCommands";
import { serialize } from "@/domain/serialization/serialize";

let editor: EditorStore;
let source: DocumentSourceStore;
let files: FileService;
let local: FileActions;
let silent: FileActions;
let autosave: Autosave;
let navigate: ReturnType<typeof vi.fn<(path: string) => void>>;
let confirmDiscard: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
const fetchSpy = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchSpy);
  fetchSpy.mockClear();
  editor = createEditorStore();
  source = createDocumentSourceStore();
  files = {
    kind: "fs-access",
    currentName: null,
    open: vi.fn(async () => null),
    save: vi.fn(async () => ({ name: "out.schemaforge.json" })),
    forget: vi.fn(),
  };
  local = {
    newModel: vi.fn(async () => undefined),
    open: vi.fn(async () => undefined),
    save: vi.fn(async () => undefined),
  };
  silent = {
    newModel: vi.fn(async () => undefined),
    open: vi.fn(async () => editor.getState().load(editor.getState().model)),
    save: vi.fn(async () => undefined),
  };
  const saveNow = vi.fn(async () => undefined);
  const reset = vi.fn();
  autosave = { getState: () => ({ saveNow, reset }) } as unknown as Autosave;
  navigate = vi.fn<(path: string) => void>();
  confirmDiscard = vi.fn<() => Promise<boolean>>(async () => true);
});

const make = () =>
  createProjectAwareFileActions({
    local,
    localWithoutAsking: silent,
    editor,
    ui: createUiStore(),
    files,
    source,
    autosave,
    confirmDiscard,
    navigate,
  });

const onServer = () =>
  source
    .getState()
    .setServer({ projectId: "p-1", name: "Shop: v2", baseRevision: 3, archived: false });

describe("Save (Ctrl+S)", () => {
  it("on a server project saves a revision, not a file", async () => {
    onServer();
    await make().save(false);
    expect(autosave.getState().saveNow).toHaveBeenCalled();
    expect(local.save).not.toHaveBeenCalled();
  });

  it("on a local model is the MVP 1 file save", async () => {
    await make().save(false);
    expect(local.save).toHaveBeenCalledWith(false);
  });
});

describe("Save to file… (US6 AS2)", () => {
  it("writes a local file from a server project, sends no project request and keeps its edits unsaved", async () => {
    onServer();
    editor.getState().dispatch(createTable());
    await make().saveToFile();
    expect(files.save).toHaveBeenCalledWith(serialize(editor.getState().model), {
      saveAs: true,
      suggestedName: "Shop- v2.schemaforge.json",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(selectIsDirty(editor.getState())).toBe(true);
    expect(source.getState().source.kind).toBe("server");
  });
});

describe("New and Open from a server project (T087)", () => {
  it("New asks about unsaved changes, then continues with a local model in /editor", async () => {
    onServer();
    await make().newModel();
    expect(confirmDiscard).toHaveBeenCalled();
    expect(source.getState().source.kind).toBe("local");
    expect(navigate).toHaveBeenCalledWith("/editor");
    expect(local.newModel).not.toHaveBeenCalled();
  });

  it("New stays on the project when the user keeps the changes", async () => {
    onServer();
    confirmDiscard.mockResolvedValueOnce(false);
    await make().newModel();
    expect(source.getState().source.kind).toBe("server");
  });

  it("Open leaves the project only when a file was opened", async () => {
    onServer();
    silent.open = vi.fn(async () => undefined);
    await make().open();
    expect(source.getState().source.kind).toBe("server");
    silent.open = vi.fn(async () => editor.getState().load(editor.getState().model));
    await make().open();
    expect(source.getState().source.kind).toBe("local");
  });

  it("on a local model, New and Open are the MVP 1 commands", async () => {
    await make().newModel();
    await make().open();
    expect(local.newModel).toHaveBeenCalled();
    expect(local.open).toHaveBeenCalled();
  });
});

describe("commands", () => {
  it("Revision history is enabled only for a server project", () => {
    const registry = createCommandRegistry();
    const openHistory = vi.fn();
    registerProjectCommands(
      registry,
      { saveToFile: vi.fn(async () => undefined), openHistory },
      source,
    );
    expect(registry.run("project.history")).toBe(false);
    onServer();
    expect(registry.run("project.history")).toBe(true);
    expect(openHistory).toHaveBeenCalled();
    expect(registry.get("model.saveToFile")?.title).toBe("Save to file…");
  });
});

describe("read-only archived project (T073)", () => {
  it("refuses model changes with the reason, keeps view changes", () => {
    editor.getState().setReadOnly("This project is archived and read-only.");
    const result = editor.getState().dispatch(createTable());
    expect(result).toMatchObject({ ok: false, reason: "This project is archived and read-only." });
    expect(editor.getState().model.schema.tables).toEqual([]);
    editor.getState().setReadOnly(null);
    expect(editor.getState().dispatch(createTable()).ok).toBe(true);
  });

  it("the unsaved-changes guard covers server edits too (FR-025)", () => {
    onServer();
    editor.getState().dispatch(createTable());
    const guard = createUnsavedGuard(editor, createUiStore());
    const event = new Event("beforeunload", { cancelable: true });
    const remove = guard.installBeforeUnload(window);
    window.dispatchEvent(event);
    remove();
    expect(event.defaultPrevented).toBe(true);
  });
});
