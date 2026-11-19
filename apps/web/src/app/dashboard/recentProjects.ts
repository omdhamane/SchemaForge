/**
 * Recently opened projects (feature 006, T040; FR-034, data-model §2). Stored per user under
 * `schemaforge:v1:recent:<userId>`, newest first, unique, at most 20; the dashboard shows the first
 * 4 that are in the loaded, non-archived list. Signed out, nothing is kept.
 */
import type { Project } from "@/app/projects/projectsApi";
import { createUserStorage, type UserStorage } from "./userStorage";

export interface RecentEntry {
  projectId: string;
  openedAt: string;
}

export const RECENT_STORED = 20;
export const RECENT_SHOWN = 4;

function parse(value: unknown): RecentEntry[] | null {
  if (!Array.isArray(value)) return null;
  const entries = value.filter(
    (e): e is RecentEntry =>
      typeof e === "object" &&
      e !== null &&
      typeof (e as RecentEntry).projectId === "string" &&
      typeof (e as RecentEntry).openedAt === "string",
  );
  return entries;
}

export function readRecent(
  userId: string,
  storage: UserStorage = createUserStorage(),
): RecentEntry[] {
  return storage.read("recent", userId, parse, []);
}

/** Moves (or inserts) the project to the front. */
export function recordRecent(
  userId: string,
  projectId: string,
  now: Date = new Date(),
  storage: UserStorage = createUserStorage(),
): RecentEntry[] {
  const entries = [
    { projectId, openedAt: now.toISOString() },
    ...readRecent(userId, storage).filter((e) => e.projectId !== projectId),
  ].slice(0, RECENT_STORED);
  storage.write("recent", userId, entries);
  return entries;
}

/** The recent projects to show: in recency order, only those in `projects` (loaded, active). */
export function shownRecent(
  entries: readonly RecentEntry[],
  projects: readonly Project[],
): Project[] {
  const byId = new Map(projects.filter((p) => !p.archived).map((p) => [p.id, p]));
  return entries
    .map((e) => byId.get(e.projectId))
    .filter((p): p is Project => p !== undefined)
    .slice(0, RECENT_SHOWN);
}
