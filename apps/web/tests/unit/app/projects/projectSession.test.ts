/**
 * T057, T059, T071, T087 (FR-011 – FR-023, FR-031, US6): the dashboard store and the project
 * session (open, import, save as copy, reload, restore, leave) against a fake projects API.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosave } from "@/app/projects/autosaveController";
import { createDocumentSourceStore } from "@/app/projects/documentSource";
import { copyName, createProjectSession, uniqueName } from "@/app/projects/projectSession";
import type { Project, ProjectsApi } from "@/app/projects/projectsApi";
import { createProjectsStore, visibleProjects } from "@/app/projects/projectsStore";
import { createEditorStore } from "@/app/store";
import { createUiStore } from "@/app/ui";
import { createTable } from "@/domain/commands/tableCommands";
import { emptyModel } from "@/domain/model";
import { serialize } from "@/domain/serialization/serialize";

const project = (
  id: string,
  name: string,
  updatedAt: string,
  extra: Partial<Project> = {},
): Project => ({
  id,
  name,
  archived: false,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt,
  latestRevision: 1,
  ...extra,
});

function fakeApi(overrides: Partial<ProjectsApi> = {}): ProjectsApi {
  return {
    list: vi.fn(async () => ({ kind: "ok" as const, projects: [] })),
    overview: vi.fn(async () => ({ kind: "ok" as const, projects: [] })),
    remove: vi.fn(async () => ({ kind: "ok" as const })),
    create: vi.fn(async (name: string) => ({
      kind: "ok" as const,
      project: project("new", name, "2026-11-12T00:00:00Z"),
    })),
    get: vi.fn(async (id: string) => ({
      kind: "ok" as const,
      project: project(id, "Shop", "2026-11-12T00:00:00Z", { latestRevision: 3 }),
    })),
    update: vi.fn(async (id: string, change: { name?: string; archived?: boolean }) => ({
      kind: "ok" as const,
      project: project(id, change.name ?? "Shop", "2026-11-12T00:00:00Z", {
        archived: change.archived ?? false,
      }),
    })),
    duplicate: vi.fn(async () => ({
      kind: "ok" as const,
      project: project("copy", "Shop (copy)", "2026-11-12T01:00:00Z"),
    })),
    document: vi.fn(async () => ({ kind: "ok" as const, text: serialize(emptyModel()) })),
    revisions: vi.fn(async () => ({ kind: "ok" as const, revisions: [], nextBefore: null })),
    save: vi.fn(async () => ({ kind: "unavailable" as const })),
    restore: vi.fn(async () => ({
      kind: "saved" as const,
      project: project("p", "Shop", "2026-11-12T00:00:00Z", { latestRevision: 4 }),
      revision: {
        number: 4,
        kind: "restore" as const,
        createdAt: "2026-11-12T00:00:00Z",
        sizeBytes: 10,
      },
    })),
    ...overrides,
  };
}

describe("projects store (dashboard)", () => {
  it("loads, sorts newest first and filters case-insensitively", async () => {
    const api = fakeApi({
      list: vi.fn(async () => ({
        kind: "ok" as const,
        projects: [
          project("a", "Old Shop", "2026-11-01T00:00:00Z"),
          project("b", "new SHOP", "2026-11-10T00:00:00Z"),
          project("c", "Blog", "2026-11-05T00:00:00Z"),
        ],
      })),
    });
    const store = createProjectsStore(api);
    expect(store.getState().status).toBe("loading");
    await store.getState().load();
    expect(store.getState().status).toBe("ready");
    expect(visibleProjects(store.getState()).map((p) => p.id)).toEqual(["b", "c", "a"]);
    store.getState().setQuery("  shop ");
    expect(visibleProjects(store.getState()).map((p) => p.id)).toEqual(["b", "a"]);
    store.getState().setQuery("nothing");
    expect(visibleProjects(store.getState())).toEqual([]);
  });

  it("switching views lists the archived projects", async () => {
    const api = fakeApi();
    const store = createProjectsStore(api);
    await store.getState().setView("archived");
    expect(api.list).toHaveBeenLastCalledWith(true);
    expect(store.getState().view).toBe("archived");
  });

  it("shows an error state when the list can't be loaded", async () => {
    const store = createProjectsStore(
      fakeApi({ list: vi.fn(async () => ({ kind: "unavailable" as const })) }),
    );
    await store.getState().load();
    expect(store.getState().status).toBe("error");
  });

  it("rename, archive, restore and duplicate update the list", async () => {
    const api = fakeApi({
      list: vi.fn(async () => ({
        kind: "ok" as const,
        projects: [project("p", "Shop", "2026-11-01T00:00:00Z")],
      })),
    });
    const store = createProjectsStore(api);
    await store.getState().load();
    expect(await store.getState().rename("p", "Store")).toEqual({ ok: true });
    expect(store.getState().projects[0]!.name).toBe("Store");
    const copy = await store.getState().duplicate("p");
    expect(copy?.name).toBe("Shop (copy)");
    expect(store.getState().projects.map((p) => p.id)).toEqual(["copy", "p"]);
    expect(await store.getState().setArchived("p", true)).toBe(true);
    expect(store.getState().projects.map((p) => p.id)).toEqual(["copy"]);
  });

  it("a refused rename returns the server's message", async () => {
    const store = createProjectsStore(
      fakeApi({
        update: vi.fn(async () => ({
          kind: "refused" as const,
          code: "NAME_INVALID",
          message: "Use a name of 1 to 100 characters.",
        })),
      }),
    );
    expect(await store.getState().rename("p", "")).toEqual({
      ok: false,
      message: "Use a name of 1 to 100 characters.",
    });
  });
});

describe("copyName", () => {
  it("appends (copy), cutting long names to 93 code points first", () => {
    expect(copyName("Shop")).toBe("Shop (copy)");
    const long = copyName("n".repeat(100));
    expect(long).toBe(`${"n".repeat(93)} (copy)`);
    expect([...copyName("😀".repeat(100))]).toHaveLength(100);
  });
});

describe("uniqueName (feature 007 FR-006)", () => {
  it("keeps a free name, else adds the first free (n), case-insensitively, within 100 code points", () => {
    expect(uniqueName(" Shop ", ["Blog"])).toBe("Shop");
    expect(uniqueName("Existing", ["existing"])).toBe("Existing (2)");
    expect(uniqueName("Existing", ["Existing", "Existing (2)"])).toBe("Existing (3)");
    const long = uniqueName("n".repeat(100), ["n".repeat(100)]);
    expect(long).toBe(`${"n".repeat(96)} (2)`);
  });
});

describe("project session", () => {
  let api: ProjectsApi;
  let session: ReturnType<typeof createProjectSession>;
  const editor = () => deps.editor;
  let deps: Parameters<typeof createProjectSession>[0];

  beforeEach(() => {
    api = fakeApi();
    const editorStore = createEditorStore();
    const source = createDocumentSourceStore();
    deps = {
      api,
      editor: editorStore,
      ui: createUiStore(),
      source,
      autosave: createAutosave({ editor: editorStore, source, api }),
      navigate: vi.fn(),
    };
    session = createProjectSession(deps);
  });

  it("opening loads the latest revision through the editor's parser and sets the server source", async () => {
    editor().getState().dispatch(createTable());
    const result = await session.open("p-1");
    expect(result.kind).toBe("opened");
    expect(api.document).toHaveBeenCalledWith("p-1", 3);
    expect(editor().getState().model.schema.tables).toEqual([]);
    expect(editor().getState().revision).toBe(editor().getState().savedRevision);
    expect(deps.source.getState().source).toEqual({
      kind: "server",
      projectId: "p-1",
      name: "Shop",
      baseRevision: 3,
      archived: false,
    });
  });

  it("an unknown project or an unreadable document is reported, and the editor is left alone", async () => {
    session = createProjectSession({
      ...deps,
      api: fakeApi({ get: vi.fn(async () => ({ kind: "notFound" as const })) }),
    });
    expect((await session.open("x")).kind).toBe("notFound");
    session = createProjectSession({
      ...deps,
      api: fakeApi({ document: vi.fn(async () => ({ kind: "ok" as const, text: "{ not json" })) }),
    });
    const before = editor().getState().model;
    expect(await session.open("p")).toMatchObject({ kind: "unreadable" });
    expect(editor().getState().model).toBe(before);
    expect(deps.source.getState().source.kind).toBe("local");
  });

  it("new project and import create on the server and open the result", async () => {
    await session.createNew("Shop");
    expect(api.create).toHaveBeenCalledWith("Shop", "create", serialize(emptyModel()));
    expect(deps.navigate).toHaveBeenCalledWith("/projects/new");
    await session.importFile("Imported", '{"formatVersion":1}');
    expect(api.create).toHaveBeenLastCalledWith("Imported", "import", '{"formatVersion":1}');
  });

  it("SQL import never takes the name of an active or archived project (feature 007 FR-006)", async () => {
    const list = vi.fn(async (archived: boolean) => ({
      kind: "ok" as const,
      projects: archived
        ? [project("b", "Existing (2)", "2026-11-02T00:00:00Z", { archived: true })]
        : [project("a", "Existing", "2026-11-01T00:00:00Z")],
    }));
    api = fakeApi({ list });
    session = createProjectSession({ ...deps, api });
    await session.importSql("Existing", "{}");
    expect(list).toHaveBeenCalledWith(false);
    expect(list).toHaveBeenCalledWith(true);
    expect(api.create).toHaveBeenCalledWith("Existing (3)", "import", "{}");
    expect(deps.navigate).toHaveBeenLastCalledWith("/projects/new");
  });

  it("SQL import creates nothing when the project list can't be read", async () => {
    api = fakeApi({ list: vi.fn(async () => ({ kind: "unavailable" as const })) });
    session = createProjectSession({ ...deps, api });
    expect(await session.importSql("Shop", "{}")).toEqual({ kind: "unavailable" });
    expect(api.create).not.toHaveBeenCalled();
  });

  it("save as copy creates '<name> (copy)' from the local model and switches to it; the original is untouched", async () => {
    await session.open("p-1");
    editor().getState().dispatch(createTable());
    const model = editor().getState().model;
    await session.saveAsCopy();
    expect(api.create).toHaveBeenCalledWith("Shop (copy)", "create", serialize(model));
    expect(deps.source.getState().source).toMatchObject({
      projectId: "new",
      name: "Shop (copy)",
      baseRevision: 1,
    });
    expect(api.save).not.toHaveBeenCalledWith(
      "p-1",
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    expect(deps.navigate).toHaveBeenCalledWith("/projects/new");
  });

  it("reload latest opens the project again", async () => {
    await session.open("p-1");
    editor().getState().dispatch(createTable());
    await session.reloadLatest();
    expect(editor().getState().model.schema.tables).toEqual([]);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("restore asks the server for a new revision on the current base, then loads it", async () => {
    await session.open("p-1");
    await session.restore(1);
    expect(api.restore).toHaveBeenCalledWith("p-1", 1, 3);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("leaving a server project switches to a local model in the editor", async () => {
    await session.open("p-1");
    session.leave();
    expect(deps.source.getState().source.kind).toBe("local");
    expect(deps.navigate).toHaveBeenCalledWith("/editor");
  });
});
