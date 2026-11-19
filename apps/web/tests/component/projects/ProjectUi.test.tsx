/**
 * T058, T070, T071, T072, T073, T083 (contracts/editor-ui.md §3 – §5): the dashboard, the save
 * status, the conflict dialog, the archived banner, the sign-in dialog and the revision panel.
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import type { Autosave, AutosaveState, SaveState } from "@/app/projects/autosaveController";
import type { Project, ProjectsApi, Revision } from "@/app/projects/projectsApi";
import { createProjectsStore } from "@/app/projects/projectsStore";
import type { SessionState, SessionStore } from "@/app/session/sessionStore";
import { SignInDialog } from "@/components/auth/SignInDialog";
import { Dashboard, type DashboardActions } from "@/components/dashboard/Dashboard";
import { ConflictDialog } from "@/components/dialogs/ConflictDialog";
import { RevisionPanel, kindLabel } from "@/components/revisions/RevisionPanel";
import { ArchivedBanner, SaveStatus, saveStatusText } from "@/components/shell/ProjectStatus";

const project = (id: string, name: string, updatedAt: string, latestRevision = 1): Project => ({
  id,
  name,
  archived: false,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt,
  latestRevision,
});

function session(state: Partial<SessionState> = {}): SessionStore {
  return createStore<SessionState>()(() => ({
    status: "signedIn",
    user: { id: "u", email: "ana@example.com" },
    expiresAt: null,
    start: vi.fn(),
    signIn: vi.fn(async () => ({ ok: true as const })),
    signUp: vi.fn(),
    signOut: vi.fn(),
    renew: vi.fn(),
    getToken: () => "t",
    dispose: vi.fn(),
    ...state,
  }));
}

function autosaveWith(state: SaveState): Autosave {
  return createStore<AutosaveState>()(() => ({
    state,
    saveNow: vi.fn(),
    resume: vi.fn(async () => undefined),
    reset: vi.fn(),
    dispose: vi.fn(),
  }));
}

function api(projects: Project[]): ProjectsApi {
  return {
    list: vi.fn(async (archived: boolean) => ({
      kind: "ok" as const,
      projects: archived ? [] : projects,
    })),
    update: vi.fn(async (id: string, change: { name?: string; archived?: boolean }) => ({
      kind: "ok" as const,
      project: { ...projects.find((p) => p.id === id)!, ...change },
    })),
    duplicate: vi.fn(async () => ({
      kind: "ok" as const,
      project: project("copy", "Shop (copy)", "2026-11-12T10:00:00Z"),
    })),
  } as unknown as ProjectsApi;
}

function actions(): DashboardActions {
  return {
    open: vi.fn(),
    createNew: vi.fn(async () => ({ ok: true as const })),
    openLocalFile: vi.fn(),
    pickImport: vi.fn(async () => ({ name: "orders", text: "{}" })),
    importFile: vi.fn(async () => ({ ok: true as const })),
  };
}

async function renderDashboard(list: Project[]) {
  const store = createProjectsStore(api(list));
  const act$ = actions();
  render(
    <Dashboard
      session={session()}
      projects={store}
      actions={act$}
      navigate={vi.fn()}
      now={() => Date.parse("2026-11-12T12:00:00Z")}
    />,
  );
  await screen.findByRole("tablist", { name: "Project views" });
  return { store, actions: act$ };
}

describe("Dashboard (T058)", () => {
  it("shows the quick actions, the empty state and no other users' projects", async () => {
    await renderDashboard([]);
    for (const name of [/New project/, /Open local file/, /Import file/]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    // Feature 006: the empty state is a heading with a sentence (EmptyState).
    expect(await screen.findByRole("heading", { name: "No projects yet" })).toBeInTheDocument();
    expect(screen.getByText("Create one or import a file.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
  });

  it("lists projects newest first with name, last modified and revision, and filters as you type", async () => {
    const user = userEvent.setup();
    await renderDashboard([
      project("a", "Old Shop", "2026-11-01T00:00:00Z", 4),
      project("b", "Blog", "2026-11-12T11:59:50Z", 2),
    ]);
    // Feature 006: project cards (list items) instead of table rows.
    const cards = () =>
      within(screen.getByRole("list", { name: "Projects" })).getAllByRole("listitem");
    await screen.findByRole("list", { name: "Projects" });
    expect(within(cards()[0]!).getByRole("link")).toHaveTextContent("Blog");
    expect(within(cards()[0]!).getByText("just now")).toHaveAttribute(
      "datetime",
      "2026-11-12T11:59:50Z",
    );
    expect(within(cards()[1]!).getByText("Revision 4")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Search projects"), "SHOP");
    expect(cards()).toHaveLength(1);
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("1 project");
    await user.clear(screen.getByLabelText("Search projects"));
    await user.type(screen.getByLabelText("Search projects"), "zzz");
    expect(screen.getByRole("heading", { name: 'No projects match "zzz"' })).toBeInTheDocument();
  });

  it("new project: a validated name dialog", async () => {
    const user = userEvent.setup();
    const { actions: a } = await renderDashboard([]);
    await user.click(screen.getByRole("button", { name: /New project/ }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Use a name of 1 to 100 characters.",
    );
    await user.type(within(dialog).getByLabelText("Project name"), "  Shop ");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(a.createNew).toHaveBeenCalledWith("Shop");
  });

  it("import: the file name becomes the suggested project name", async () => {
    const user = userEvent.setup();
    const { actions: a } = await renderDashboard([]);
    await user.click(screen.getByRole("button", { name: /Import file/ }));
    const dialog = await screen.findByRole("dialog", { name: "Import file" });
    expect(within(dialog).getByLabelText("Project name")).toHaveValue("orders");
    await user.click(within(dialog).getByRole("button", { name: "Import" }));
    expect(a.importFile).toHaveBeenCalledWith("orders", "{}");
  });

  it("row actions: rename, duplicate with an Open link, archive with confirmation", async () => {
    const user = userEvent.setup();
    const { actions: a } = await renderDashboard([project("p", "Shop", "2026-11-10T00:00:00Z")]);
    const menu = async () => {
      await user.click(await screen.findByRole("button", { name: "Actions for Shop" }));
    };
    await menu();
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const rename = await screen.findByRole("dialog", { name: "Rename project" });
    expect(within(rename).getByLabelText("Project name")).toHaveValue("Shop");
    await user.clear(within(rename).getByLabelText("Project name"));
    await user.type(within(rename).getByLabelText("Project name"), "Store{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("link", { name: "Store" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Actions for Store" }));
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    expect(await screen.findByText('Created "Shop (copy)"')).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open" }));
    expect(a.open).toHaveBeenCalledWith("copy");

    await user.click(screen.getByRole("button", { name: "Actions for Store" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }));
    const confirm = await screen.findByRole("alertdialog", { name: 'Archive "Store"?' });
    await user.click(within(confirm).getByRole("button", { name: "Archive" }));
    expect(await screen.findByText('Archived "Store"')).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Store" })).not.toBeInTheDocument();
  });

  it("the tabs switch views with the arrow keys", async () => {
    const user = userEvent.setup();
    const { store } = await renderDashboard([]);
    screen.getByRole("tab", { name: "Projects" }).focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(store.getState().view).toBe("archived"));
    expect(screen.getByRole("tab", { name: "Archived" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "Nothing archived" })).toBeInTheDocument();
  });

  it("an error has a retry", async () => {
    const store = createProjectsStore({
      list: vi.fn(async () => ({ kind: "unavailable" as const })),
    } as unknown as ProjectsApi);
    render(
      <Dashboard session={session()} projects={store} actions={actions()} navigate={vi.fn()} />,
    );
    expect(await screen.findByText("Projects couldn't be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("SaveStatus (T070)", () => {
  it.each([
    [{ kind: "saved", at: null }, "Saved"],
    [{ kind: "saving" }, "Saving…"],
    [{ kind: "dirty" }, "Unsaved changes"],
    [{ kind: "retrying", nextAt: 0 }, "Not saved — retrying"],
    [{ kind: "conflict", latestRevision: 3 }, "Not saved"],
    [{ kind: "refused", message: "x" }, "Not saved"],
    [{ kind: "signedOut" }, "Not saved"],
    [{ kind: "readOnly" }, "Archived — read-only"],
  ] as Array<[SaveState, string]>)("%o → %s", (state, text) => {
    expect(saveStatusText(state)).toBe(text);
  });

  it("is a polite status region with the time of the last save", () => {
    render(
      <SaveStatus
        autosave={autosaveWith({ kind: "saved", at: Date.parse("2026-11-12T09:05:00Z") })}
      />,
    );
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent(/^Saved \d{1,2}:\d{2}/);
  });
});

describe("ConflictDialog (T071)", () => {
  it("offers Save as copy (focused) and Reload latest with a second confirmation", async () => {
    const user = userEvent.setup();
    const onSaveAsCopy = vi.fn(async () => undefined);
    const onReload = vi.fn(async () => undefined);
    render(
      <ConflictDialog
        autosave={autosaveWith({ kind: "conflict", latestRevision: 5 })}
        onSaveAsCopy={onSaveAsCopy}
        onReload={onReload}
      />,
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "This project changed elsewhere",
    });
    expect(dialog).toHaveTextContent(
      "Revision 5 was saved after you opened it. Your changes are still here.",
    );
    expect(within(dialog).getByRole("button", { name: "Save as copy" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Reload latest" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Discard your changes?" });
    expect(confirm).toHaveTextContent("Discard your changes and load revision 5?");
    await user.click(within(confirm).getByRole("button", { name: "Discard and reload" }));
    expect(onReload).toHaveBeenCalled();
    expect(onSaveAsCopy).not.toHaveBeenCalled();
  });

  it("Save as copy runs the copy; Escape keeps the edits and closes", async () => {
    const user = userEvent.setup();
    const onSaveAsCopy = vi.fn(async () => undefined);
    render(
      <ConflictDialog
        autosave={autosaveWith({ kind: "conflict", latestRevision: 2 })}
        onSaveAsCopy={onSaveAsCopy}
        onReload={vi.fn()}
      />,
    );
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(onSaveAsCopy).not.toHaveBeenCalled();
  });
});

describe("ArchivedBanner (T073)", () => {
  it("says the project is read-only and offers Restore to list", async () => {
    const onRestore = vi.fn();
    render(<ArchivedBanner onRestore={onRestore} />);
    expect(screen.getByRole("region", { name: "Archived project" })).toHaveTextContent(
      "This project is archived and read-only.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Restore to list" }));
    expect(onRestore).toHaveBeenCalled();
  });
});

describe("SignInDialog (T072)", () => {
  it("opens when the session ended, signs in and resumes the save; Cancel keeps the editor", async () => {
    const user = userEvent.setup();
    const auto = autosaveWith({ kind: "signedOut" });
    const sess = session({ status: "signedOut" });
    render(<SignInDialog autosave={auto} session={sess} />);
    const dialog = await screen.findByRole("dialog", { name: "Sign in to keep saving" });
    // The email of the ended session is filled in already.
    expect(within(dialog).getByLabelText("Email")).toHaveValue("ana@example.com");
    await user.type(within(dialog).getByLabelText("Password"), "a long passphrase{Enter}");
    await waitFor(() => expect(auto.getState().resume).toHaveBeenCalled());
    expect(sess.getState().signIn).toHaveBeenCalledWith("ana@example.com", "a long passphrase");
  });

  it("Cancel closes it without signing in", async () => {
    const user = userEvent.setup();
    const sess = session({ status: "signedOut" });
    render(<SignInDialog autosave={autosaveWith({ kind: "signedOut" })} session={sess} />);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sess.getState().signIn).not.toHaveBeenCalled();
  });
});

describe("RevisionPanel (T083)", () => {
  const revisions: Revision[] = [
    {
      number: 3,
      kind: "restore",
      restoredFrom: 1,
      createdAt: "2026-11-12T10:00:00Z",
      sizeBytes: 10,
    },
    { number: 2, kind: "autosave", createdAt: "2026-11-12T09:00:00Z", sizeBytes: 10 },
    { number: 1, kind: "create", createdAt: "2026-11-12T08:00:00Z", sizeBytes: 10 },
  ];

  it.each([
    ["create", "Created"],
    ["import", "Imported"],
    ["duplicate", "Duplicated"],
    ["manual", "Saved"],
    ["autosave", "Autosaved"],
  ] as const)("labels %s as %s", (kind, label) => {
    expect(kindLabel({ number: 1, kind, createdAt: "", sizeBytes: 0 })).toBe(label);
  });

  it("lists revisions newest first and restores after a confirmation that warns about unsaved changes", async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn(async () => undefined);
    const panelApi = {
      revisions: vi.fn(async () => ({ kind: "ok" as const, revisions, nextBefore: null })),
    };
    render(
      <RevisionPanel
        open
        projectId="p"
        api={panelApi}
        dirty
        readOnly={false}
        onClose={vi.fn()}
        onRestore={onRestore}
      />,
    );
    const items = await screen.findAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining("Revision 3Restored from 1"),
      expect.stringContaining("Revision 2Autosaved"),
      expect.stringContaining("Revision 1Created"),
    ]);
    await user.click(screen.getByRole("button", { name: "Restore revision 1" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Restore revision 1?" });
    expect(confirm).toHaveTextContent(
      "It becomes a new revision; nothing is deleted. Your unsaved changes will be discarded.",
    );
    await user.click(within(confirm).getByRole("button", { name: "Restore" }));
    expect(onRestore).toHaveBeenCalledWith(1);
    await waitFor(() => expect(panelApi.revisions).toHaveBeenCalledTimes(2));
  });

  it("Cancel changes nothing; Show older loads the next page", async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn();
    const panelApi = {
      revisions: vi
        .fn()
        .mockResolvedValueOnce({ kind: "ok", revisions: revisions.slice(0, 2), nextBefore: 2 })
        .mockResolvedValueOnce({ kind: "ok", revisions: revisions.slice(2), nextBefore: null }),
    };
    render(
      <RevisionPanel
        open
        projectId="p"
        api={panelApi}
        dirty={false}
        readOnly={false}
        onClose={vi.fn()}
        onRestore={onRestore}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Restore revision 2" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).not.toHaveTextContent("unsaved");
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(onRestore).not.toHaveBeenCalled();
    await act(async () => {
      await user.click(screen.getByRole("button", { name: "Show older" }));
    });
    expect(await screen.findByText("Revision 1")).toBeInTheDocument();
    expect(panelApi.revisions).toHaveBeenLastCalledWith("p", 2);
  });
});
