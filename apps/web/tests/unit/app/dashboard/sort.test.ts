/**
 * T037 (feature 006; FR-032, data-model §3): sorting the dashboard and keeping the choice per user.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PREFERENCES,
  readPreferences,
  sortProjects,
  updatePreferences,
} from "@/app/dashboard/preferences";
import type { Project } from "@/app/projects/projectsApi";

const p = (id: string, name: string, createdAt: string, updatedAt: string): Project => ({
  id,
  name,
  archived: false,
  createdAt,
  updatedAt,
  latestRevision: 1,
});

const list = [
  p("1", "beta", "2026-11-03T00:00:00Z", "2026-11-05T00:00:00Z"),
  p("2", "Alpha", "2026-11-01T00:00:00Z", "2026-11-09T00:00:00Z"),
  p("3", "Ärger", "2026-11-02T00:00:00Z", "2026-11-01T00:00:00Z"),
  p("4", "project 10", "2026-11-04T00:00:00Z", "2026-11-02T00:00:00Z"),
  p("5", "project 9", "2026-11-05T00:00:00Z", "2026-11-03T00:00:00Z"),
];
const names = (projects: Project[]) => projects.map((x) => x.name);

beforeEach(() => localStorage.clear());

describe("sorting", () => {
  it("by last edited, newest first and oldest first", () => {
    expect(names(sortProjects(list, "lastEdited", "desc"))).toEqual([
      "Alpha",
      "beta",
      "project 9",
      "project 10",
      "Ärger",
    ]);
    expect(names(sortProjects(list, "lastEdited", "asc"))[0]).toBe("Ärger");
  });

  it("by name, locale-aware and ignoring case, both directions", () => {
    expect(names(sortProjects(list, "name", "asc"))).toEqual([
      "Alpha",
      "Ärger",
      "beta",
      "project 9",
      "project 10",
    ]);
    expect(names(sortProjects(list, "name", "desc"))[0]).toBe("project 10");
  });

  it("by created, both directions", () => {
    expect(names(sortProjects(list, "created", "asc"))).toEqual([
      "Alpha",
      "Ärger",
      "beta",
      "project 10",
      "project 9",
    ]);
    expect(names(sortProjects(list, "created", "desc"))[0]).toBe("project 9");
  });
});

describe("the sort is kept per user", () => {
  it("defaults to last edited, newest first", () => {
    expect(readPreferences("u1")).toEqual(DEFAULT_PREFERENCES);
  });

  it("is stored for the user only", () => {
    updatePreferences("u1", { dashboardSort: "name", dashboardDirection: "asc" });
    expect(readPreferences("u1").dashboardSort).toBe("name");
    expect(readPreferences("u2").dashboardSort).toBe("lastEdited");
  });

  it("ignores unknown and invalid fields", () => {
    localStorage.setItem(
      "schemaforge:v1:prefs:u1",
      JSON.stringify({
        dashboardSort: "size",
        extra: 1,
        propertiesSections: { keys: "closed", x: "open" },
        collapsedPanels: ["properties", "nope", 3],
      }),
    );
    expect(readPreferences("u1")).toEqual({
      dashboardSort: "lastEdited",
      dashboardDirection: "desc",
      propertiesSections: { keys: "closed" },
      collapsedPanels: ["properties"],
    });
  });
});
