/**
 * Per-user preferences (feature 006, T040 / T050; FR-028, FR-032, data-model §3), stored under
 * `schemaforge:v1:prefs:<userId>` (or `…:local` signed out): the dashboard sort, the open or
 * closed sections of the properties panel, and the collapsed side panels (feature 009, FR-010). Unknown fields are ignored; an unreadable value falls
 * back to the defaults.
 */
import type { Project } from "@/app/projects/projectsApi";
import { createUserStorage, type UserStorage } from "./userStorage";

export type DashboardSort = "lastEdited" | "name" | "created";
export type SortDirection = "asc" | "desc";
export type SectionId = "columns" | "keys" | "indexes" | "relationships";
export type PanelId = "modelingTools" | "properties";
export type PanelState = "expanded" | "collapsed";

export interface Preferences {
  dashboardSort: DashboardSort;
  dashboardDirection: SortDirection;
  propertiesSections: Partial<Record<SectionId, "open" | "closed">>;
  /** Missing = expanded. */
  panels: Partial<Record<PanelId, PanelState>>;
}

const SORTS: readonly DashboardSort[] = ["lastEdited", "name", "created"];
const SECTIONS: readonly SectionId[] = ["columns", "keys", "indexes", "relationships"];
const PANELS: readonly PanelId[] = ["modelingTools", "properties"];

/** The natural direction of a sort: newest first for dates, A to Z for names. */
export const defaultDirection = (sort: DashboardSort): SortDirection =>
  sort === "name" ? "asc" : "desc";

export const DEFAULT_PREFERENCES: Preferences = {
  dashboardSort: "lastEdited",
  dashboardDirection: "desc",
  propertiesSections: {},
  panels: {},
};

function parse(value: unknown): Preferences | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const sort = SORTS.includes(raw.dashboardSort as DashboardSort)
    ? (raw.dashboardSort as DashboardSort)
    : DEFAULT_PREFERENCES.dashboardSort;
  const direction =
    raw.dashboardDirection === "asc" || raw.dashboardDirection === "desc"
      ? raw.dashboardDirection
      : defaultDirection(sort);
  const sections: Preferences["propertiesSections"] = {};
  const rawSections = raw.propertiesSections;
  if (typeof rawSections === "object" && rawSections !== null) {
    for (const id of SECTIONS) {
      const state = (rawSections as Record<string, unknown>)[id];
      if (state === "open" || state === "closed") sections[id] = state;
    }
  }
  const panels: Preferences["panels"] = {};
  const rawPanels = raw.panels;
  if (typeof rawPanels === "object" && rawPanels !== null) {
    for (const id of PANELS) {
      const state = (rawPanels as Record<string, unknown>)[id];
      if (state === "expanded" || state === "collapsed") panels[id] = state;
    }
  }
  return {
    dashboardSort: sort,
    dashboardDirection: direction,
    propertiesSections: sections,
    panels,
  };
}

export function readPreferences(
  userId: string | null,
  storage: UserStorage = createUserStorage(),
): Preferences {
  return storage.read("prefs", userId, parse, DEFAULT_PREFERENCES);
}

export function updatePreferences(
  userId: string | null,
  change: Partial<Preferences>,
  storage: UserStorage = createUserStorage(),
): Preferences {
  const next = { ...readPreferences(userId, storage), ...change };
  storage.write("prefs", userId, next);
  return next;
}

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/** Sorts projects (FR-032): last edited, name (locale-aware, ignoring case) or created. */
export function sortProjects(
  projects: readonly Project[],
  sort: DashboardSort,
  direction: SortDirection,
): Project[] {
  const compare = (a: Project, b: Project): number => {
    switch (sort) {
      case "name":
        return collator.compare(a.name, b.name) || a.id.localeCompare(b.id);
      case "created":
        return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
      default:
        return a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id);
    }
  };
  const sign = direction === "asc" ? 1 : -1;
  return [...projects].sort((a, b) => sign * compare(a, b));
}
