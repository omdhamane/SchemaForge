/**
 * The project dashboard (feature 004, T065; FR-010 – FR-017, contracts/editor-ui.md §3): navy
 * header with the account menu, three quick-action cards, search, the Projects / Archived tabs and
 * the project table with its row actions. Keyboard operable throughout; design tokens only.
 */
import { Archive, FilePlus2, FolderOpen, MoreHorizontal, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useStore } from "zustand";
import type { ProjectsStore, ProjectsView } from "@/app/projects/projectsStore";
import { visibleProjects } from "@/app/projects/projectsStore";
import type { Project } from "@/app/projects/projectsApi";
import type { SessionStore } from "@/app/session/sessionStore";
import { UserMenu } from "@/components/shell/UserMenu";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface DashboardActions {
  open(projectId: string): void;
  createNew(name: string): Promise<{ ok: true } | { ok: false; message: string }>;
  /** Picks a local file and opens it in the editor (MVP 1). */
  openLocalFile(): void;
  /** Picks a local file and checks it; null when cancelled, `message` when refused. */
  pickImport(): Promise<{ name: string; text: string } | { message: string } | null>;
  importFile(name: string, text: string): Promise<{ ok: true } | { ok: false; message: string }>;
}

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const primaryButton = `inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60 ${focusRing}`;
const secondaryButton = `inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 text-sm font-medium text-foreground ${focusRing}`;

function relativeTime(iso: string, now: number): string {
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString();
}

interface NameDialogProps {
  open: boolean;
  title: string;
  description: string;
  initial: string;
  confirmLabel: string;
  onCancel(): void;
  onSubmit(name: string): Promise<{ ok: true } | { ok: false; message: string }>;
}

function NameDialog(props: NameDialogProps) {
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
    <form noValidate onSubmit={(event) => void submit(event)}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <div className="my-4">
        <label htmlFor={`${ids}-name`} className="block text-sm font-medium">
          Project name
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

function QuickAction({
  icon,
  title,
  description,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-start gap-3 rounded-lg border border-border bg-surface p-4 text-left hover:border-ring ${focusRing}`}
    >
      <span aria-hidden="true" className="mt-0.5 text-primary">
        {icon}
      </span>
      <span>
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-sm text-muted-foreground">{description}</span>
      </span>
    </button>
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
  const list = visibleProjects(state);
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

  const countText =
    state.status !== "ready" ? "" : `${list.length} project${list.length === 1 ? "" : "s"}`;

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="flex h-12 shrink-0 items-center gap-4 bg-header px-4 text-header-foreground">
        <span className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <span aria-hidden="true" className="inline-block size-2.5 rounded-sm bg-header-accent" />
          SchemaForge
        </span>
        <div className="ml-auto">
          <UserMenu session={session} navigate={navigate} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 p-6">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold focus:outline-none">
          Projects
        </h1>

        <section aria-label="Quick actions" className="mt-6 grid gap-4 sm:grid-cols-3">
          <QuickAction
            icon={<FilePlus2 className="size-5" />}
            title="New project"
            description="Start an empty model saved on the server."
            onClick={() => setDialog({ kind: "new" })}
          />
          <QuickAction
            icon={<FolderOpen className="size-5" />}
            title="Open local file"
            description="Work on a file from this computer."
            onClick={actions.openLocalFile}
          />
          <QuickAction
            icon={<Upload className="size-5" />}
            title="Import file"
            description="Save a local file as a new project."
            onClick={() =>
              void actions.pickImport().then((picked) => {
                if (!picked) return;
                if ("message" in picked) setNotice({ message: picked.message });
                else setDialog({ kind: "import", ...picked });
              })
            }
          />
        </section>

        <div className="mt-8 flex flex-wrap items-end justify-between gap-4">
          <div role="tablist" aria-label="Project views" className="flex gap-1">
            {tab("active", "Projects")}
            {tab("archived", "Archived")}
          </div>
          <div>
            <label htmlFor={`${ids}-search`} className="block text-sm font-medium">
              Search projects
            </label>
            <input
              id={`${ids}-search`}
              type="search"
              value={state.query}
              onChange={(event) => projects.getState().setQuery(event.target.value)}
              className={`mt-1 h-9 w-64 rounded-md border border-input bg-background px-3 text-sm ${focusRing}`}
            />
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
            <span>{notice.message}</span>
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
          className="mt-4"
        >
          {state.status === "error" ? (
            <div className="rounded-md border border-destructive p-4 text-sm">
              <p>Projects couldn&apos;t be loaded.</p>
              <button
                type="button"
                className={`${secondaryButton} mt-3`}
                onClick={() => void projects.getState().load()}
              >
                Retry
              </button>
            </div>
          ) : state.status === "loading" ? (
            <p className="text-sm text-muted-foreground">Loading projects…</p>
          ) : state.projects.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {state.view === "archived"
                ? "No archived projects."
                : "No projects yet. Create one or import a file."}
            </p>
          ) : list.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No projects match &quot;{state.query.trim()}&quot;.
            </p>
          ) : (
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">
                {state.view === "archived" ? "Archived projects" : "Projects"}
              </caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Name
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Last modified
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Revision
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((project) => (
                  <tr key={project.id} className="border-b border-border">
                    <td className="py-2 pr-4">
                      <a
                        href={`/projects/${project.id}`}
                        onClick={(event) => {
                          event.preventDefault();
                          actions.open(project.id);
                        }}
                        className={`inline-flex min-h-6 items-center font-medium text-primary underline ${focusRing}`}
                      >
                        {project.name}
                      </a>
                    </td>
                    <td className="py-2 pr-4">
                      <time
                        dateTime={project.updatedAt}
                        title={new Date(project.updatedAt).toLocaleString()}
                      >
                        {relativeTime(project.updatedAt, currentTime)}
                      </time>
                    </td>
                    <td className="py-2 pr-4">{project.latestRevision}</td>
                    <td className="py-2 text-right">
                      <DropdownMenu modal={false}>
                        <DropdownMenuTrigger
                          aria-label={`Actions for ${project.name}`}
                          className={`inline-flex size-8 items-center justify-center rounded-md hover:bg-muted ${focusRing}`}
                        >
                          <MoreHorizontal aria-hidden="true" className="size-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-40">
                          <DropdownMenuItem onSelect={() => actions.open(project.id)}>
                            Open
                          </DropdownMenuItem>
                          {state.view === "active" ? (
                            <>
                              <DropdownMenuItem
                                onSelect={() => setDialog({ kind: "rename", project })}
                              >
                                Rename
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() =>
                                  void projects
                                    .getState()
                                    .duplicate(project.id)
                                    .then((copy) => {
                                      setNotice(
                                        copy
                                          ? {
                                              message: `Created "${copy.name}"`,
                                              projectId: copy.id,
                                            }
                                          : { message: "The project couldn't be duplicated." },
                                      );
                                    })
                                }
                              >
                                Duplicate
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => setDialog({ kind: "archive", project })}
                              >
                                Archive
                              </DropdownMenuItem>
                            </>
                          ) : (
                            <>
                              <DropdownMenuItem
                                onSelect={() =>
                                  void projects
                                    .getState()
                                    .setArchived(project.id, false)
                                    .then((ok) => {
                                      setNotice({
                                        message: ok
                                          ? `Restored "${project.name}" to the list`
                                          : "The project couldn't be restored.",
                                      });
                                    })
                                }
                              >
                                Restore to list
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() =>
                                  void projects
                                    .getState()
                                    .duplicate(project.id)
                                    .then((copy) => {
                                      setNotice(
                                        copy
                                          ? {
                                              message: `Created "${copy.name}"`,
                                              projectId: copy.id,
                                            }
                                          : { message: "The project couldn't be duplicated." },
                                      );
                                    })
                                }
                              >
                                Duplicate
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </main>

      <NameDialog
        open={dialog.kind === "new"}
        title="New project"
        description="The project starts with an empty model and is saved on the server."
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
        description="The file becomes a new project saved on the server."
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
        title="Rename project"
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
            <AlertDialogTitle>
              Archive {dialog.kind === "archive" ? `"${dialog.project.name}"` : "project"}?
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
                        : "The project couldn't be archived.",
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
