/**
 * Feature 015: a signed-in session and the projects API stubbed in the page (no stack): list,
 * overview, rename/archive (PATCH), duplicate and delete. The stub keeps its own list, so the UI
 * sees its changes.
 */
import type { Page } from "@playwright/test";

export interface StubSchema {
  id: string;
  name: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  latestRevision: number;
  revisions: number;
  storageBytes: number;
  tables: number;
  rows: number;
}

export function schema(n: number, name: string, change: Partial<StubSchema> = {}): StubSchema {
  const day = String(1 + (n % 27)).padStart(2, "0");
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    name,
    archived: false,
    createdAt: `2026-11-${day}T08:00:00Z`,
    updatedAt: `2026-12-${day}T09:00:00Z`,
    latestRevision: 1 + (n % 5),
    revisions: 1 + (n % 5),
    storageBytes: 1200 * (n + 1),
    tables: n % 7,
    rows: n * 3,
    ...change,
  };
}

const project = ({ id, name, archived, createdAt, updatedAt, latestRevision }: StubSchema) => ({
  id,
  name,
  archived,
  createdAt,
  updatedAt,
  latestRevision,
});

export async function stubSignedIn(page: Page, initial: StubSchema[]) {
  let list = [...initial];
  const deleted: string[] = [];
  await page.route("**/api/v1/auth/refresh", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        accessToken: "e2e-token",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        user: { id: "u-1", email: "ana@example.com" },
      }),
    }),
  );
  await page.route(/\/api\/v1\/projects(\/[^?]*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const rest = url.pathname.replace(/^.*\/api\/v1\/projects\/?/, "");
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (rest === "" && request.method() === "GET") {
      const archived = url.searchParams.get("archived") === "true";
      return json(200, { projects: list.filter((p) => p.archived === archived).map(project) });
    }
    if (rest === "overview") return json(200, { projects: list });
    const [id, action] = rest.split("/");
    const found = list.find((p) => p.id === id);
    if (!found) return json(404, { code: "PROJECT_NOT_FOUND", message: "Not found." });
    if (!action && request.method() === "DELETE") {
      list = list.filter((p) => p.id !== id);
      deleted.push(id!);
      return route.fulfill({ status: 204 });
    }
    if (!action && request.method() === "PATCH") {
      const change = request.postDataJSON() as Partial<StubSchema>;
      Object.assign(found, change, { updatedAt: new Date().toISOString() });
      return json(200, project(found));
    }
    if (action === "duplicate") {
      const copy = { ...found, id: `${found.id.slice(0, -4)}9999`, name: `${found.name} (copy)` };
      list = [copy, ...list];
      return json(201, project(copy));
    }
    return json(404, { code: "PROJECT_NOT_FOUND", message: "Not found." });
  });
  return { deleted, current: () => list };
}

/** The sizes the overflow check runs at (FR-008). */
export const WIDTHS = [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 375, height: 812 },
] as const;
