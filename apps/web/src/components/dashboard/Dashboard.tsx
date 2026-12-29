/**
 * The project dashboard (feature 004, T065; FR-010 – FR-017, contracts/editor-ui.md §3): navy
 * header with the account menu, three quick-action cards, search, the Projects / Archived tabs and
 * the project table with its row actions. Keyboard operable throughout; design tokens only.
 */
import {
  Archive,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  FolderOpen,
  Search,
  Settings2,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useStore } from "zustand";
import type { ProjectsStore, ProjectsView } from "@/app/projects/projectsStore";
import { visibleProjects } from "@/app/projects/projectsStore";
import type { Project } from "@/app/projects/projectsApi";
import type { SessionStore } from "@/app/session/sessionStore";
import {
  defaultDirection,
  readPreferences,
  sortProjects,
  updatePreferences,
  type DashboardSort,
  type Preferences,
  type SortDirection,
} from "@/app/dashboard/preferences";
import { readRecent, shownRecent } from "@/app/dashboard/recentProjects";
import { EmptyState } from "@/components/common/EmptyState";
import { SkeletonCards } from "@/components/common/Skeleton";
import { AppHeader } from "@/components/shell/AppHeader";
import { ProjectCard, type ProjectCardActions } from "./ProjectCard";
import { QuickActions } from "./QuickActions";
import { SchemaSearch } from "./SchemaSearch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PAGE_COLUMN, PAGE_MAIN } from "@/components/shell/PageScroll";

export interface DashboardActions {
  open(projectId: string): void;
  createNew(name: string): Promise<{ ok: true } | { ok: false; message: string }>;
  /** Picks a local file and opens it in the editor (MVP 1). */
  openLocalFile(): void;
  /** Picks a local file and checks it; null when cancelled, `message` when refused. */
  pickImport(): Promise<{ name: string; text: string } | { message: string } | null>;
  importFile(name: string, text: string): Promise<{ ok: true } | { ok: false; message: string }>;
  /** Feature 007: opens "Import SQL" (the dialog is mounted by the app). */
  importSql?(): void;
  /** Feature 019: opens a project's full-page SQL Worksheet. */
  openWorksheet?(projectId: string): void;
}

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const primaryButton = `inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60 ${focusRing}`;
const gridClass = "grid grid-cols-[repeat(auto-fill,minmax(17.5rem,1fr))] gap-4";

/** The sort direction button's name says what it shows (contracts/layout.md §4). */
function directionLabel(sort: DashboardSort, direction: SortDirection): string {
  if (sort === "name") return direction === "asc" ? "A to Z" : "Z to A";
  return direction === "desc" ? "Newest first" : "Oldest first";
}

const secondaryButton = `inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 text-sm font-medium text-foreground ${focusRing}`;

export interface NameDialogProps {
  open: boolean;
  title: string;
  description: string;
  initial: string;
  confirmLabel: string;
  onCancel(): void;
  onSubmit(name: string): Promise<{ ok: true } | { ok: false; message: string }>;
}

export function NameDialog(props: NameDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={(next) => (next ? undefined : props.onCancel())}>
      <DialogContent>
        {/* Mounted with the dialog, so every opening starts from `initial`. */}
        <NameForm {...props} />
      </DialogContent>
    </Dialog>
  );
}

function NameForm({
  title,
  description,
  initial,
  confirmLabel,
  onCancel,
  onSubmit,
}: NameDialogProps) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ids = useId();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length === 0 || [...trimmed].length > 100) {
      setError("Use a name of 1 to 100 characters.");
      return;
    }
    setBusy(true);
    const result = await onSubmit(trimmed);
    setBusy(false);
    if (!result.ok) setError(result.message);
  }

  return (
    // `contents`: the header, field and footer lay out in the dialog's grid, so the footer's
    // negative margins reach the dialog's edges without overflowing the form (feature 015).
    <form noValidate onSubmit={(event) => void submit(event)} className="contents">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <div>
        <label htmlFor={`${ids}-name`} className="block text-sm font-medium">
          Schema name
        </label>
        <input
          id={`${ids}-name`}
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${ids}-error` : undefined}
          className={`mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm ${error ? "border-destructive" : "border-input"} ${focusRing}`}
        />
        {error && (
          <p id={`${ids}-error`} role="alert" className="mt-1 text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <button type="button" className={secondaryButton} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className={primaryButton} disabled={busy}>
          {confirmLabel}
        </button>
      </DialogFooter>
    </form>
  );
}

type Dialogs =
  | { kind: "none" }
  | { kind: "new" }
  | { kind: "import"; name: string; text: string }
  | { kind: "rename"; project: Project }
  | { kind: "archive"; project: Project };

export function Dashboard({
  session,
  projects,
  actions,
  navigate,
  now = () => Date.now(),
}: {
  session: SessionStore;
  projects: ProjectsStore;
  actions: DashboardActions;
  navigate(path: string): void;
  now?: () => number;
}) {
  const state = useStore(projects);
  const userId = useStore(session, (s) => s.user?.id ?? null);
  const [prefs, setPrefsState] = useState(() => readPreferences(userId));
  const setPrefs = (change: Partial<Preferences>) =>
    setPrefsState(updatePreferences(userId, change));
  const list = sortProjects(visibleProjects(state), prefs.dashboardSort, prefs.dashboardDirection);
  // Recent projects (FR-034): the active view only, filtered by the search like the grid.
  const [recentEntries] = useState(() => (userId ? readRecent(userId) : []));
  const recent =
    state.view === "active" && state.status === "ready"
      ? shownRecent(recentEntries, visibleProjects(state))
      : [];
  const continueWith =
    state.view === "active" && state.status === "ready"
      ? (shownRecent(recentEntries, state.projects)[0] ?? null)
      : null;
  const [dialog, setDialog] = useState<Dialogs>({ kind: "none" });
  const [notice, setNotice] = useState<{ message: string; projectId?: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [currentTime] = useState(now);
  const ids = useId();

  useEffect(() => {
    heading.current?.focus();
    void projects.getState().load();
  }, [projects]);

  const close = () => setDialog({ kind: "none" });
  const openProject = (project: Project) => actions.open(project.id);
  const startImport = () =>
    void actions.pickImport().then((picked) => {
      if (!picked) return;
      if ("message" in picked) setNotice({ message: picked.message });
      else setDialog({ kind: "import", ...picked });
    });
  const duplicate = (project: Project) =>
    void projects
      .getState()
      .duplicate(project.id)
      .then((copy) => {
        setNotice(
          copy
            ? { message: `Created "${copy.name}"`, projectId: copy.id }
            : { message: "The schema couldn't be duplicated." },
        );
      });
  const cardActions: ProjectCardActions = {
    open: openProject,
    rename: (project) => setDialog({ kind: "rename", project }),
    duplicate,
    archive: (project) => setDialog({ kind: "archive", project }),
    restore: (project) =>
      void projects
        .getState()
        .setArchived(project.id, false)
        .then((ok) => {
          setNotice({
            message: ok
              ? `Restored "${project.name}" to the list`
              : "The schema couldn't be restored.",
          });
        }),
    ...(actions.openWorksheet
      ? { worksheet: (project: Project) => actions.openWorksheet?.(project.id) }
      : {}),
  };
  const tab = (view: ProjectsView, label: string) => (
    <button
      type="button"
      role="tab"
      id={`${ids}-tab-${view}`}
      aria-selected={state.view === view}
      aria-controls={`${ids}-panel`}
      tabIndex={state.view === view ? 0 : -1}
      onClick={() => void projects.getState().setView(view)}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
          event.preventDefault();
          const next: ProjectsView = view === "active" ? "archived" : "active";
          void projects.getState().setView(next);
          document.getElementById(`${ids}-tab-${next}`)?.focus();
        }
      }}
      className={`h-9 rounded-md px-3 text-sm font-medium ${state.view === view ? "bg-secondary text-secondary-foreground" : "text-muted-foreground"} ${focusRing}`}
    >
      {label}
    </button>
  );

  const plural = (n: number) => `${n} schema${n === 1 ? "" : "s"}`;
  // FR-033: the search announces how many projects match.
  const countText =
    state.status !== "ready"
      ? ""
      : state.query.trim()
        ? list.length === 0
          ? "No schemas match"
          : `${plural(list.length)} match${list.length === 1 ? "es" : ""}`
        : plural(list.length);

  return (
    <div className={PAGE_COLUMN}>
      <AppHeader variant="dashboard" session={session} navigate={navigate} />

      <main className={PAGE_MAIN}>
        <div className="mx-auto w-full max-w-310 p-6">
          <h1 ref={heading} tabIndex={-1} className="text-display font-semibold focus:outline-none">
            Schemas
          </h1>
          <p className="mt-1 text-title text-muted-foreground">How can we help you design?</p>
          <div className="mt-4 max-w-2xl">
            <SchemaSearch
              query={state.query}
              results={state.status === "ready" ? list : []}
              now={currentTime}
              onQueryChange={(query) => projects.getState().setQuery(query)}
              onOpen={openProject}
              onShowAll={() => document.getElementById(`${ids}-panel`)?.focus()}
            />
          </div>

          <div className="mt-6">
            <QuickActions
              recent={continueWith}
              onNew={() => setDialog({ kind: "new" })}
              onImport={startImport}
              onOpenLocal={actions.openLocalFile}
              onImportSql={actions.importSql}
              onContinue={(project) => openProject(project)}
            />
          </div>

          {recent.length > 0 ? (
            <section aria-labelledby={`${ids}-recent`} className="mt-8">
              <h2 id={`${ids}-recent`} className="text-heading font-semibold">
                Recent
              </h2>
              <ul aria-label="Recent schemas" className={`mt-3 ${gridClass}`}>
                {recent.map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    now={currentTime}
                    archived={false}
                    actions={cardActions}
                  />
                ))}
              </ul>
            </section>
          ) : null}

          <div className="mt-8 flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div role="tablist" aria-label="Schema views" className="flex gap-1">
                {tab("active", "Schemas")}
                {tab("archived", "Archived")}
              </div>
              <a
                href="/schemas"
                onClick={(event) => {
                  event.preventDefault();
                  navigate("/schemas");
                }}
                className={`${secondaryButton} gap-1.5`}
              >
                <Settings2 aria-hidden="true" className="size-4" />
                Manage schemas
              </a>
            </div>
            <div className="flex items-end gap-2">
              <div>
                <label htmlFor={`${ids}-sort`} className="block text-body-sm font-medium">
                  Sort by
                </label>
                <select
                  id={`${ids}-sort`}
                  value={prefs.dashboardSort}
                  onChange={(event) => {
                    const sort = event.target.value as DashboardSort;
                    setPrefs({ dashboardSort: sort, dashboardDirection: defaultDirection(sort) });
                  }}
                  className={`mt-1 h-9 rounded-input border border-sf-input-border bg-surface px-2 text-body-sm ${focusRing}`}
                >
                  <option value="lastEdited">Last edited</option>
                  <option value="name">Name</option>
                  <option value="created">Created</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() =>
                  setPrefs({
                    dashboardDirection: prefs.dashboardDirection === "asc" ? "desc" : "asc",
                  })
                }
                className={`${secondaryButton} gap-1.5`}
              >
                {prefs.dashboardDirection === "asc" ? (
                  <ArrowUpNarrowWide aria-hidden="true" className="size-4" />
                ) : (
                  <ArrowDownWideNarrow aria-hidden="true" className="size-4" />
                )}
                {directionLabel(prefs.dashboardSort, prefs.dashboardDirection)}
              </button>
            </div>
          </div>

          <p role="status" aria-live="polite" className="sr-only">
            {countText}
          </p>
          {notice && (
            <div
              role="status"
              className="mt-4 flex items-center gap-3 rounded-md border border-border bg-surface p-3 text-sm"
            >
              <span className="min-w-0 wrap-anywhere">{notice.message}</span>
              {notice.projectId && (
                <button
                  type="button"
                  className={`font-medium text-primary underline ${focusRing}`}
                  onClick={() => actions.open(notice.projectId!)}
                >
                  Open
                </button>
              )}
            </div>
          )}

          <div
            id={`${ids}-panel`}
            role="tabpanel"
            aria-labelledby={`${ids}-tab-${state.view}`}
            aria-busy={state.status === "loading"}
            tabIndex={-1}
            className="mt-4 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {state.status === "error" ? (
              <div className="rounded-card border border-error bg-surface p-4 text-sm">
                <p>Schemas couldn&apos;t be loaded.</p>
                <button
                  type="button"
                  className={`${secondaryButton} mt-3`}
                  onClick={() => void projects.getState().load()}
                >
                  Retry
                </button>
              </div>
            ) : state.status === "loading" ? (
              <SkeletonCards count={6} label="Loading schemas…" />
            ) : state.projects.length === 0 ? (
              state.view === "archived" ? (
                <EmptyState icon={<Archive />} heading="Nothing archived" headingLevel={2}>
                  Archived schemas appear here. Nothing is ever deleted.
                </EmptyState>
              ) : (
                <EmptyState
                  icon={<FolderOpen />}
                  heading="No schemas yet"
                  headingLevel={2}
                  actions={[
                    {
                      label: "Create your first schema",
                      onClick: () => setDialog({ kind: "new" }),
                    },
                    { label: "Import a file", onClick: startImport },
                  ]}
                >
                  Create one or import a file.
                </EmptyState>
              )
            ) : list.length === 0 ? (
              <EmptyState
                icon={<Search />}
                heading={`No schemas match "${state.query.trim()}"`}
                headingLevel={2}
                actions={[
                  { label: "Clear search", onClick: () => projects.getState().setQuery("") },
                ]}
              >
                Try another name.
              </EmptyState>
            ) : (
              <ul
                aria-label={state.view === "archived" ? "Archived schemas" : "Schemas"}
                className={gridClass}
              >
                {list.map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    now={currentTime}
                    archived={state.view === "archived"}
                    actions={cardActions}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      </main>

      <NameDialog
        open={dialog.kind === "new"}
        title="New schema"
        description="The schema starts with an empty model and is saved on the server."
        initial=""
        confirmLabel="Create"
        onCancel={close}
        onSubmit={async (name) => {
          const result = await actions.createNew(name);
          if (result.ok) close();
          return result;
        }}
      />
      <NameDialog
        open={dialog.kind === "import"}
        title="Import file"
        description="The file becomes a new schema saved on the server."
        initial={dialog.kind === "import" ? dialog.name : ""}
        confirmLabel="Import"
        onCancel={close}
        onSubmit={async (name) => {
          if (dialog.kind !== "import") return { ok: true };
          const result = await actions.importFile(name, dialog.text);
          if (result.ok) close();
          return result;
        }}
      />
      <NameDialog
        open={dialog.kind === "rename"}
        title="Rename schema"
        description="Renaming doesn't create a new revision."
        initial={dialog.kind === "rename" ? dialog.project.name : ""}
        confirmLabel="Rename"
        onCancel={close}
        onSubmit={async (name) => {
          if (dialog.kind !== "rename") return { ok: true };
          const result = await projects.getState().rename(dialog.project.id, name);
          if (result.ok) close();
          return result;
        }}
      />
      <AlertDialog
        open={dialog.kind === "archive"}
        onOpenChange={(next) => (next ? undefined : close())}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">
              Archive {dialog.kind === "archive" ? `"${dialog.project.name}"` : "schema"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              It moves to Archived. You can restore it to the list at any time; nothing is deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={focusRing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={focusRing}
              onClick={() => {
                if (dialog.kind !== "archive") return;
                const target = dialog.project;
                void projects
                  .getState()
                  .setArchived(target.id, true)
                  .then((ok) => {
                    setNotice({
                      message: ok
                        ? `Archived "${target.name}"`
                        : "The schema couldn't be archived.",
                    });
                  });
              }}
            >
              <Archive aria-hidden="true" className="size-4" />
              Archive
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
