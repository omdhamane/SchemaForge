/**
 * Revision history (feature 004, T086; FR-030, FR-031, US4, contracts/editor-ui.md §5): revisions
 * newest first, 50 at a time, each with a Restore button and a confirmation. A restore adds a new
 * revision; nothing is deleted.
 */
import { useEffect, useState } from "react";

/** The list itself; it loads when it mounts (with the dialog, or again after a restore). */
function RevisionList({
  projectId,
  api,
  readOnly,
  onRestore,
}: {
  projectId: string;
  api: Pick<ProjectsApi, "revisions">;
  readOnly: boolean;
  onRestore(number: number): void;
}) {
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  const apply = (result: Awaited<ReturnType<ProjectsApi["revisions"]>>, append: boolean) => {
    if (result.kind !== "ok") {
      setStatus("error");
      return;
    }
    setRevisions((current) => (append ? [...current, ...result.revisions] : result.revisions));
    setNextBefore(result.nextBefore);
    setStatus("ready");
  };

  useEffect(() => {
    let live = true;
    void api.revisions(projectId).then((result) => {
      if (!live) return;
      if (result.kind !== "ok") {
        setStatus("error");
        return;
      }
      setRevisions(result.revisions);
      setNextBefore(result.nextBefore);
      setStatus("ready");
    });
    return () => {
      live = false;
    };
  }, [api, projectId]);

  if (status === "error") return <p className="text-sm">The revisions couldn&apos;t be loaded.</p>;
  return (
    <>
      <ol
        aria-label="Revisions"
        aria-busy={status === "loading"}
        className="divide-y divide-border"
      >
        {revisions.map((revision) => (
          <li key={revision.number} className="flex items-center gap-3 py-2 text-sm">
            <span className="font-medium">Revision {revision.number}</span>
            <span className="text-muted-foreground">{kindLabel(revision)}</span>
            <time dateTime={revision.createdAt} className="text-muted-foreground">
              {new Date(revision.createdAt).toLocaleString()}
            </time>
            <button
              type="button"
              disabled={readOnly}
              aria-label={`Restore revision ${revision.number}`}
              onClick={() => onRestore(revision.number)}
              className={`ml-auto inline-flex h-8 items-center rounded-md border border-input bg-background px-3 text-sm font-medium disabled:opacity-60 ${focusRing}`}
            >
              Restore
            </button>
          </li>
        ))}
      </ol>
      {nextBefore !== null && status === "ready" && (
        <button
          type="button"
          onClick={() => {
            setStatus("loading");
            void api.revisions(projectId, nextBefore).then((result) => apply(result, true));
          }}
          className={`mt-2 inline-flex h-8 items-center rounded-md border border-input bg-background px-3 text-sm font-medium ${focusRing}`}
        >
          Show older
        </button>
      )}
    </>
  );
}

import type { ProjectsApi, Revision } from "@/app/projects/projectsApi";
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
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export function kindLabel(revision: Revision): string {
  switch (revision.kind) {
    case "create":
      return "Created";
    case "import":
      return "Imported";
    case "duplicate":
      return "Duplicated";
    case "manual":
      return "Saved";
    case "autosave":
      return "Autosaved";
    default:
      return revision.restoredFrom ? `Restored from ${revision.restoredFrom}` : "Restored";
  }
}

export function RevisionPanel({
  open,
  projectId,
  api,
  dirty,
  readOnly,
  onClose,
  onRestore,
}: {
  open: boolean;
  projectId: string | null;
  api: Pick<ProjectsApi, "revisions">;
  dirty: boolean;
  readOnly: boolean;
  onClose(): void;
  onRestore(number: number): Promise<void>;
}) {
  const [confirm, setConfirm] = useState<number | null>(null);
  // Bumped after a restore, so the list (a child mounted with the dialog) loads again.
  const [generation, setGeneration] = useState(0);

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
        <DialogContent className="max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Revision history</DialogTitle>
            <DialogDescription>
              Restoring a revision adds a new revision; nothing is deleted.
            </DialogDescription>
          </DialogHeader>
          {projectId && (
            <RevisionList
              key={`${projectId}-${generation}`}
              projectId={projectId}
              api={api}
              readOnly={readOnly}
              onRestore={setConfirm}
            />
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={confirm !== null}
        onOpenChange={(next) => (next ? undefined : setConfirm(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore revision {confirm}?</AlertDialogTitle>
            <AlertDialogDescription>
              It becomes a new revision; nothing is deleted.
              {dirty ? " Your unsaved changes will be discarded." : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={focusRing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={focusRing}
              onClick={() => {
                const number = confirm;
                setConfirm(null);
                if (number !== null) void onRestore(number).then(() => setGeneration((g) => g + 1));
              }}
            >
              Restore
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
