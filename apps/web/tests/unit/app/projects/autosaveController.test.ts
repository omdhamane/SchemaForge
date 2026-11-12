/**
 * T069 (FR-024, FR-025, US3; research R13): the autosave state machine, with fake timers and a
 * fake projects API. Saves 3 s after the last edit, at the latest 60 s after the first unsaved
 * edit, one request at a time; retries with back-off; stops on conflict, archive and refusal.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosave, type Autosave } from "@/app/projects/autosaveController";
import { createDocumentSourceStore, type DocumentSourceStore } from "@/app/projects/documentSource";
import type { ProjectsApi, SaveOutcome } from "@/app/projects/projectsApi";
import { createEditorStore, type EditorStore } from "@/app/store";
import { createTable } from "@/domain/commands/tableCommands";

let editor: EditorStore;
let source: DocumentSourceStore;
let autosave: Autosave;
let outcomes: Array<SaveOutcome | Promise<SaveOutcome>>;
let saves: Array<{ base: number; kind: string; text: string }>;

const project = (latestRevision: number) => ({
  id: "p-1",
  name: "Shop",
  archived: false,
  createdAt: "2026-11-12T09:00:00Z",
  updatedAt: "2026-11-12T09:00:00Z",
  latestRevision,
});
const saved = (n: number): SaveOutcome => ({
  kind: "saved",
  project: project(n),
  revision: { number: n, kind: "autosave", createdAt: "2026-11-12T09:00:00Z", sizeBytes: 10 },
});

const api = {
  save: vi.fn(async (_id: string, base: number, kind: string, text: string) => {
    saves.push({ base, kind, text });
    return (outcomes.shift() ?? saved(base + 1)) as SaveOutcome;
  }),
} as unknown as ProjectsApi;

function edit() {
  editor.getState().dispatch(createTable());
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 10, 12, 9, 0, 0));
  outcomes = [];
  saves = [];
  editor = createEditorStore();
  source = createDocumentSourceStore();
  source.getState().setServer({ projectId: "p-1", name: "Shop", baseRevision: 1, archived: false });
  autosave = createAutosave({ editor, source, api });
});

afterEach(() => {
  autosave.getState().dispose();
  vi.useRealTimers();
});

const state = () => autosave.getState().state;

describe("timing (FR-024)", () => {
  it("saves 3 s after the last edit, as an autosave on the current base", async () => {
    edit();
    expect(state().kind).toBe("dirty");
    await vi.advanceTimersByTimeAsync(2_900);
    expect(saves).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(saves).toEqual([expect.objectContaining({ base: 1, kind: "autosave" })]);
    expect(state()).toMatchObject({ kind: "saved" });
    expect(source.getState().source).toMatchObject({ baseRevision: 2 });
    expect(editor.getState().revision).toBe(editor.getState().savedRevision);
  });

  it("each edit restarts the 3 s delay", async () => {
    edit();
    await vi.advanceTimersByTimeAsync(2_000);
    edit();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(saves).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(saves).toHaveLength(1);
  });

  it("saves at the latest 60 s after the first unsaved edit, even during continuous editing", async () => {
    edit();
    for (let i = 0; i < 30; i++) {
      await vi.advanceTimersByTimeAsync(2_000);
      edit();
    }
    expect(saves.length).toBeGreaterThanOrEqual(1);
    expect(saves[0]!.kind).toBe("autosave");
  });

  it("never saves while nothing changed", async () => {
    await vi.advanceTimersByTimeAsync(120_000);
    expect(saves).toHaveLength(0);
    expect(state()).toMatchObject({ kind: "saved", at: null });
  });
});

describe("one request at a time", () => {
  it("an edit during a save schedules the next save and keeps the project dirty", async () => {
    let release!: (outcome: SaveOutcome) => void;
    outcomes = [new Promise<SaveOutcome>((resolve) => (release = resolve))];
    edit();
    await vi.advanceTimersByTimeAsync(3_100);
    expect(state().kind).toBe("saving");
    edit();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(saves).toHaveLength(1);
    release(saved(2));
    await vi.advanceTimersByTimeAsync(0);
    expect(state().kind).toBe("dirty");
    expect(editor.getState().revision).not.toBe(editor.getState().savedRevision);
    await vi.advanceTimersByTimeAsync(3_100);
    expect(saves).toHaveLength(2);
    expect(saves[1]!.base).toBe(2);
    expect(state().kind).toBe("saved");
  });

  it("a manual save runs at once as kind manual", async () => {
    edit();
    await autosave.getState().saveNow();
    expect(saves).toEqual([expect.objectContaining({ kind: "manual", base: 1 })]);
  });

  it("an unchanged answer counts as saved", async () => {
    outcomes = [{ kind: "unchanged", project: project(1) }];
    edit();
    await autosave.getState().saveNow();
    expect(state().kind).toBe("saved");
    expect(source.getState().source).toMatchObject({ baseRevision: 1 });
  });
});

describe("failures", () => {
  it("retries after 2, 4, 8, 16 and 30 s, then every 30 s, and never shows saved for unsent edits", async () => {
    outcomes = Array.from({ length: 7 }, () => ({ kind: "unavailable" }) as SaveOutcome);
    edit();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(saves).toHaveLength(1);
    expect(state().kind).toBe("retrying");
    for (const [delay, count] of [
      [2_000, 2],
      [4_000, 3],
      [8_000, 4],
      [16_000, 5],
      [30_000, 6],
      [30_000, 7],
    ] as const) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(saves).toHaveLength(count - 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(saves).toHaveLength(count);
      expect(state().kind).not.toBe("saved");
    }
    await vi.advanceTimersByTimeAsync(30_000);
    expect(state().kind).toBe("saved");
  });

  it("a conflict stops autosave until it is resolved", async () => {
    outcomes = [{ kind: "conflict", latestRevision: 4 }];
    edit();
    await vi.advanceTimersByTimeAsync(3_100);
    expect(state()).toEqual({ kind: "conflict", latestRevision: 4 });
    edit();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(saves).toHaveLength(1);
  });

  it("an archived project becomes read-only", async () => {
    outcomes = [{ kind: "archived" }];
    edit();
    await vi.advanceTimersByTimeAsync(3_100);
    expect(state().kind).toBe("readOnly");
    expect(source.getState().source).toMatchObject({ archived: true });
  });

  it.each([
    [
      {
        kind: "refused",
        code: "DOCUMENT_REFUSED",
        message: "This file is not a valid SchemaForge model.",
      },
    ],
    [{ kind: "tooLarge", message: "The model is larger than 10 MB." }],
  ] as SaveOutcome[][])("a refused document (%o) stops autosave and shows why", async (outcome) => {
    outcomes = [outcome];
    edit();
    await vi.advanceTimersByTimeAsync(3_100);
    expect(state()).toMatchObject({ kind: "refused" });
    edit();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(saves).toHaveLength(1);
  });

  it("an ended session keeps the edits and waits; resume() saves on the same base", async () => {
    outcomes = [{ kind: "signedOut" }];
    edit();
    await vi.advanceTimersByTimeAsync(3_100);
    expect(state().kind).toBe("signedOut");
    expect(editor.getState().revision).not.toBe(editor.getState().savedRevision);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(saves).toHaveLength(1);
    await autosave.getState().resume();
    expect(saves).toHaveLength(2);
    expect(saves[1]!.base).toBe(1);
    expect(state().kind).toBe("saved");
  });
});

describe("source", () => {
  it("does nothing for a local file", async () => {
    source.getState().setLocal();
    edit();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(saves).toHaveLength(0);
  });

  it("does nothing for an archived project", async () => {
    source.getState().update({ archived: true });
    autosave.getState().reset();
    expect(state().kind).toBe("readOnly");
    edit();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(saves).toHaveLength(0);
  });

  it("reset() forgets the previous project's state and timers", async () => {
    outcomes = [{ kind: "conflict", latestRevision: 3 }];
    edit();
    await vi.advanceTimersByTimeAsync(3_100);
    autosave.getState().reset();
    expect(state()).toEqual({ kind: "saved", at: null });
  });
});
