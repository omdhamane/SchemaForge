/**
 * Feature 015 (US2; FR-004 – FR-006): Manage schemas lists every schema with its counts and size,
 * and offers open, rename, duplicate, archive/restore and permanent delete (type the name).
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import { createManageStore, formatBytes } from "@/app/projects/manageStore";
import type { ProjectOverview, ProjectsApi } from "@/app/projects/projectsApi";
import type { SessionState, SessionStore } from "@/app/session/sessionStore";
import { ManageSchemas } from "@/components/manage/ManageSchemas";

const shop: ProjectOverview = {
  id: "p1",
  name: "Shop",
  archived: false,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-12-20T09:00:00Z",
  latestRevision: 4,
  revisions: 4,
  storageBytes: 5 * 1024,
  tables: 3,
  rows: 12,
};
const old: ProjectOverview = {
  ...shop,
  id: "p2",
  name: "Old",
  archived: true,
  updatedAt: "2026-11-02T00:00:00Z",
  revisions: 1,
  storageBytes: 300,
  tables: 0,
  rows: 0,
};

function session(): SessionStore {
  return createStore<SessionState>()(() => ({
    status: "signedIn",
    user: { id: "u", email: "ana@example.com" },
    expiresAt: null,
    start: vi.fn(),
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(),
    renew: vi.fn(),
    getToken: () => "t",
    dispose: vi.fn(),
  })) as unknown as SessionStore;
}

function fakeApi(list: ProjectOverview[]) {
  let rows = [...list];
  const api = {
    overview: vi.fn(async () => ({ kind: "ok" as const, projects: rows })),
    update: vi.fn(async (id: string, change: { name?: string; archived?: boolean }) => {
      rows = rows.map((r) => (r.id === id ? { ...r, ...change } : r));
      return { kind: "ok" as const, project: rows.find((r) => r.id === id)! };
    }),
    duplicate: vi.fn(async () => {
      const copy = { ...shop, id: "p3", name: "Shop (copy)", updatedAt: "2026-12-21T00:00:00Z" };
      rows = [...rows, copy];
      return { kind: "ok" as const, project: copy };
    }),
    remove: vi.fn(async (id: string) => {
      rows = rows.filter((r) => r.id !== id);
      return { kind: "ok" as const };
    }),
  };
  return api as unknown as ProjectsApi & typeof api;
}

function renderPage(list = [shop, old]) {
  const api = fakeApi(list);
  const store = createManageStore(api);
  const open = vi.fn();
  render(<ManageSchemas session={session()} store={store} open={open} navigate={vi.fn()} />);
  return { api, open };
}

describe("ManageSchemas", () => {
  it("lists every schema with tables, rows, revisions, storage, created and last edited", async () => {
    renderPage();
    const table = await screen.findByRole("table", { name: "Your schemas" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual([
      "Name",
      "Tables",
      "Rows",
      "Revisions",
      "Storage",
      "Created",
      "Last edited",
      "Actions",
    ]);
    const row = within(table).getByRole("row", { name: /Shop/ });
    expect(
      within(row)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual([
      "3",
      "12",
      "4",
      "~5.0 KB",
      new Date(shop.createdAt).toLocaleDateString(),
      new Date(shop.updatedAt).toLocaleDateString(),
      "Open",
    ]);
    // Archived schemas are listed too, newest edit first.
    const names = within(table)
      .getAllByRole("rowheader")
      .map((h) => h.textContent);
    expect(names).toEqual(["Shop", "OldArchived"]);
  });

  it("opens a schema from its name or the Open button", async () => {
    const { open } = renderPage();
    await userEvent.click(await screen.findByRole("link", { name: "Shop" }));
    await userEvent.click(screen.getByRole("button", { name: "Open Shop" }));
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledWith("p1");
  });

  it("renames, duplicates, archives and restores", async () => {
    const { api } = renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Shop" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const name = await screen.findByLabelText("Schema name");
    await userEvent.clear(name);
    await userEvent.type(name, "Store{Enter}");
    expect(api.update).toHaveBeenCalledWith("p1", { name: "Store" });
    expect(await screen.findByRole("link", { name: "Store" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Actions for Store" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    expect(await screen.findByText('Created "Shop (copy)"')).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Actions for Old" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Restore to list" }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith("p2", { archived: false }));

    await userEvent.click(screen.getByRole("button", { name: "Actions for Store" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
    await userEvent.click(await screen.findByRole("button", { name: "Archive" }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith("p1", { archived: true }));
  });

  it("deletes permanently only after the exact name is typed", async () => {
    const { api } = renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Shop" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete permanently…" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(
      /all its revisions, and its sandbox runs and worksheet sessions/,
    );
    const confirm = within(dialog).getByRole("button", { name: "Delete permanently" });
    expect(confirm).toBeDisabled();
    const input = within(dialog).getByLabelText("Type Shop to confirm");
    await userEvent.type(input, "shop");
    expect(confirm).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, "Shop");
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    expect(api.remove).toHaveBeenCalledWith("p1");
    expect(await screen.findByText('Deleted "Shop" permanently')).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Shop" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("keeps the dialog open with the reason when the delete fails", async () => {
    const api = fakeApi([shop]);
    api.remove.mockResolvedValueOnce({ kind: "unavailable" } as never);
    render(
      <ManageSchemas
        session={session()}
        store={createManageStore(api)}
        open={vi.fn()}
        navigate={vi.fn()}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Shop" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete permanently…" }));
    await userEvent.type(await screen.findByLabelText("Type Shop to confirm"), "Shop{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("The schema couldn't be deleted.");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("shows an error with Retry when the list can't be loaded", async () => {
    const api = fakeApi([]);
    api.overview.mockResolvedValueOnce({ kind: "unavailable" } as never);
    render(
      <ManageSchemas
        session={session()}
        store={createManageStore(api)}
        open={vi.fn()}
        navigate={vi.fn()}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No schemas yet")).toBeInTheDocument();
  });
});

describe("formatBytes", () => {
  it.each([
    [812, "812 B"],
    [4300, "4.2 KB"],
    [1.3 * 1024 * 1024, "1.3 MB"],
  ])("%d → %s", (bytes, text) => expect(formatBytes(bytes)).toBe(text));
});
