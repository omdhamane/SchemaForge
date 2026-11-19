/**
 * T037 (feature 006; FR-034, data-model §2): recently opened projects, per user.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  readRecent,
  recordRecent,
  RECENT_SHOWN,
  RECENT_STORED,
  shownRecent,
} from "@/app/dashboard/recentProjects";
import { storageKey } from "@/app/dashboard/userStorage";
import type { Project } from "@/app/projects/projectsApi";

const project = (id: string, archived = false): Project => ({
  id,
  name: `Project ${id}`,
  archived,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
  latestRevision: 1,
});

beforeEach(() => localStorage.clear());

describe("recent projects", () => {
  it("records an opened project first, once", () => {
    recordRecent("u1", "a", new Date("2026-11-19T10:00:00Z"));
    recordRecent("u1", "b", new Date("2026-11-19T11:00:00Z"));
    recordRecent("u1", "a", new Date("2026-11-19T12:00:00Z"));
    expect(readRecent("u1").map((e) => e.projectId)).toEqual(["a", "b"]);
    expect(readRecent("u1")[0]!.openedAt).toBe("2026-11-19T12:00:00.000Z");
  });

  it(`stores at most ${RECENT_STORED} and shows at most ${RECENT_SHOWN}`, () => {
    const ids = Array.from({ length: 25 }, (_, i) => `p${i}`);
    for (const id of ids) recordRecent("u1", id);
    const entries = readRecent("u1");
    expect(entries).toHaveLength(RECENT_STORED);
    expect(
      shownRecent(
        entries,
        ids.map((id) => project(id)),
      ).map((p) => p.id),
    ).toEqual(["p24", "p23", "p22", "p21"]);
  });

  it("leaves out archived and missing projects", () => {
    for (const id of ["a", "b", "c"]) recordRecent("u1", id);
    const shown = shownRecent(readRecent("u1"), [project("a"), project("b", true)]);
    expect(shown.map((p) => p.id)).toEqual(["a"]);
  });

  it("never shows another user's recents", () => {
    recordRecent("u1", "a");
    expect(readRecent("u2")).toEqual([]);
    expect(localStorage.getItem(storageKey("recent", "u1"))).toContain('"a"');
  });

  it("treats an unreadable value as empty", () => {
    localStorage.setItem(storageKey("recent", "u1"), "{not json");
    expect(readRecent("u1")).toEqual([]);
    recordRecent("u1", "a");
    expect(readRecent("u1").map((e) => e.projectId)).toEqual(["a"]);
  });
});
