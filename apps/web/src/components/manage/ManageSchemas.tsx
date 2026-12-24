/**
 * Manage schemas (feature 015, US2; FR-004 – FR-006): a table of every schema of the signed-in
 * user with tables, rows, revisions, approximate storage, created and last edited, and the
 * actions open, rename, duplicate, archive/restore and permanent delete. The table scrolls
 * horizontally inside its own region on narrow screens; the page scrolls in `main`.
 */
import { Archive, FolderOpen, MoreHorizontal } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useStore } from "zustand";
import { formatBytes, type ManageStore } from "@/app/projects/manageStore";
import type { ProjectOverview } from "@/app/projects/projectsApi";
import type { SessionStore } from "@/app/session/sessionStore";
import { EmptyState } from "@/components/common/EmptyState";
import { NameDialog } from "@/components/dashboard/Dashboard";
import { AppHeader } from "@/components/shell/AppHeader";
import { PAGE_COLUMN, PAGE_MAIN } from "@/components/shell/PageScroll";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DeleteSchemaDialog } from "./DeleteSchemaDialog";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const secondaryButton = `inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-3 text-sm font-medium text-foreground ${focusRing}`;

type Dialogs =
  | { kind: "none" }
  | { kind: "rename"; schema: ProjectOverview }
  | { kind: "archive"; schema: ProjectOverview }
  | { kind: "delete"; schema: ProjectOverview };

function DateCell({ iso }: { iso: string }) {
  const date = new Date(iso);
  return (
    <time dateTime={iso} title={date.toLocaleString()}>
      {date.toLocaleDateString()}
    </time>
  );
}

export function ManageSchemas({
  session,
  store,
  open,
  navigate,
}: {
  session: SessionStore;
  store: ManageStore;
  open(projectId: string): void;
  navigate(path: string): void;
}) {
  const state = useStore(store);
  const [dialog, setDialog] = useState<Dialogs>({ kind: "none" });
  const [notice, setNotice] = useState<{ message: string; projectId?: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const ids = useId();
  const close = () => setDialog({ kind: "none" });

  useEffect(() => {
    heading.current?.focus();
    void store.getState().load();
  }, [store]);

  const duplicate = (schema: ProjectOverview) =>
    void store
      .getState()
      .duplicate(schema.id)
      .then((copy) =>
        setNotice(
          copy
            ? { message: `Created "${copy.name}"`, projectId: copy.id }
            : { message: "The schema couldn't be duplicated." },
        ),
      );
  const restore = (schema: ProjectOverview) =>
    void store
      .getState()
      .setArchived(schema.id, false)
      .then((ok) =>
        setNotice({
          message: ok ? `Restored "${schema.name}"` : "The schema couldn't be restored.",
        }),
      );

  const count = state.schemas.length;

  return (
    <div className={PAGE_COLUMN}>
      <AppHeader variant="manage" session={session} navigate={navigate} />
      <main className={PAGE_MAIN}>
        <div className="mx-auto w-full max-w-310 p-4 sm:p-6">
          <h1 ref={heading} tabIndex={-1} className="text-display font-semibold focus:outline-none">
            Manage schemas
          </h1>
          <p className="mt-1 text-body text-muted-foreground">
            Every schema you own, active and archived, with its size and history.
          </p>

          <p role="status" aria-live="polite" className="sr-only">
            {state.status === "ready" ? `${count} schema${count === 1 ? "" : "s"}` : ""}
          </p>
          {notice && (
            <div
              role="status"
              className="mt-4 flex min-w-0 flex-wrap items-center gap-3 rounded-md border border-border bg-surface p-3 text-sm"
            >
              <span className="min-w-0 wrap-anywhere">{notice.message}</span>
              {notice.projectId && (
                <button
                  type="button"
                  className={`font-medium text-primary underline ${focusRing}`}
                  onClick={() => open(notice.projectId!)}
                >
                  Open
                </button>
              )}
            </div>
          )}

          <div className="mt-6" aria-busy={state.status === "loading"}>
            {state.status === "error" ? (
              <div className="rounded-card border border-error bg-surface p-4 text-sm">
                <p>Schemas couldn&apos;t be loaded.</p>
                <button
                  type="button"
                  className={`${secondaryButton} mt-3`}
                  onClick={() => void store.getState().load()}
                >
                  Retry
                </button>
              </div>
            ) : state.status === "loading" ? (
              <p className="text-body-sm text-muted-foreground">Loading schemas…</p>
            ) : count === 0 ? (
              <EmptyState icon={<FolderOpen />} heading="No schemas yet" headingLevel={2}>
                Create one from the dashboard.
              </EmptyState>
            ) : (
              <div
                role="region"
                aria-labelledby={`${ids}-caption`}
                // A scrollable region must be reachable by keyboard (scrollable-region-focusable).
                // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                tabIndex={0}
                className={`overflow-x-auto rounded-card border border-card-border bg-surface shadow-card ${focusRing}`}
              >
                <table className="w-full min-w-200 table-fixed border-collapse text-body-sm">
                  <caption id={`${ids}-caption`} className="sr-only">
                    Your schemas
                  </caption>
                  <colgroup>
                    <col />
                    <col className="w-20" />
                    <col className="w-20" />
                    <col className="w-24" />
                    <col className="w-28" />
                    <col className="w-28" />
                    <col className="w-28" />
                    <col className="w-32" />
                  </colgroup>
                  <thead className="bg-muted text-left text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-4 py-2 font-medium">
                        Name
                      </th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">
                        Tables
                      </th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">
                        Rows
                      </th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">
                        Revisions
                      </th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">
                        <abbr title="Approximate storage" className="no-underline">
                          Storage
                        </abbr>
                      </th>
                      <th scope="col" className="px-2 py-2 font-medium">
                        Created
                      </th>
                      <th scope="col" className="px-2 py-2 font-medium">
                        Last edited
                      </th>
                      <th scope="col" className="px-4 py-2 text-right font-medium">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.schemas.map((schema) => (
                      <tr key={schema.id} className="border-t border-card-border">
                        <th scope="row" className="px-4 py-2 text-left font-medium">
                          <div className="flex min-w-0 items-center gap-2">
                            <a
                              href={`/projects/${schema.id}`}
                              title={schema.name}
                              onClick={(event) => {
                                event.preventDefault();
                                open(schema.id);
                              }}
                              className={`min-w-0 truncate rounded text-ink hover:underline ${focusRing}`}
                            >
                              {schema.name}
                            </a>
                            {schema.archived && (
                              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">
                                Archived
                              </span>
                            )}
                          </div>
                        </th>
                        <td className="px-2 py-2 text-right tabular-nums">{schema.tables}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{schema.rows}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{schema.revisions}</td>
                        <td className="px-2 py-2 text-right tabular-nums">
                          ~{formatBytes(schema.storageBytes)}
                        </td>
                        <td className="px-2 py-2">
                          <DateCell iso={schema.createdAt} />
                        </td>
                        <td className="px-2 py-2">
                          <DateCell iso={schema.updatedAt} />
                        </td>
                        <td className="px-4 py-2">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              aria-label={`Open ${schema.name}`}
                              onClick={() => open(schema.id)}
                              className={`${secondaryButton} h-8`}
                            >
                              Open
                            </button>
                            <DropdownMenu modal={false}>
                              <DropdownMenuTrigger
                                aria-label={`Actions for ${schema.name}`}
                                className={`inline-flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-muted ${focusRing}`}
                              >
                                <MoreHorizontal aria-hidden="true" className="size-4" />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="min-w-44">
                                {schema.archived ? (
                                  <DropdownMenuItem onSelect={() => restore(schema)}>
                                    Restore to list
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem
                                    onSelect={() => setDialog({ kind: "rename", schema })}
                                  >
                                    Rename
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem onSelect={() => duplicate(schema)}>
                                  Duplicate
                                </DropdownMenuItem>
                                {schema.archived ? null : (
                                  <DropdownMenuItem
                                    onSelect={() => setDialog({ kind: "archive", schema })}
                                  >
                                    Archive
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  variant="destructive"
                                  onSelect={() => setDialog({ kind: "delete", schema })}
                                >
                                  Delete permanently…
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </main>

      <NameDialog
        open={dialog.kind === "rename"}
        title="Rename schema"
        description="Renaming doesn't create a new revision."
        initial={dialog.kind === "rename" ? dialog.schema.name : ""}
        confirmLabel="Rename"
        onCancel={close}
        onSubmit={async (name) => {
          if (dialog.kind !== "rename") return { ok: true };
          const result = await store.getState().rename(dialog.schema.id, name);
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
              Archive {dialog.kind === "archive" ? `"${dialog.schema.name}"` : "schema"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              It moves to Archived. You can restore it at any time; nothing is deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={focusRing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={focusRing}
              onClick={() => {
                if (dialog.kind !== "archive") return;
                const target = dialog.schema;
                void store
                  .getState()
                  .setArchived(target.id, true)
                  .then((ok) =>
                    setNotice({
                      message: ok
                        ? `Archived "${target.name}"`
                        : "The schema couldn't be archived.",
                    }),
                  );
              }}
            >
              <Archive aria-hidden="true" className="size-4" />
              Archive
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <DeleteSchemaDialog
        name={dialog.kind === "delete" ? dialog.schema.name : null}
        onCancel={close}
        onDelete={async () => {
          if (dialog.kind !== "delete") return { ok: true };
          const target = dialog.schema;
          const result = await store.getState().remove(target.id);
          if (result.ok) {
            close();
            setNotice({ message: `Deleted "${target.name}" permanently` });
            heading.current?.focus();
          }
          return result;
        }}
      />
    </div>
  );
}
