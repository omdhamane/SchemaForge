/**
 * The sandbox panel's History tab (feature 005, T074; FR-025, contracts/editor-ui.md §2): the
 * project's unexpired runs, newest first, each with its status badge, revision, queued time and
 * an "Open" button.
 */
import type { RunState } from "@/app/sandbox/runStore";
import { statusText } from "@/app/sandbox/runStore";
import { StatusBadge } from "./StatusBadge";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export function RunHistory({
  history,
  onOpen,
}: {
  history: RunState["history"];
  onOpen(runId: string): void;
}) {
  if (history === null || history.kind === "loading") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading runs…
      </p>
    );
  }
  if (history.kind === "error") {
    return <p className="text-sm">The runs couldn&apos;t be loaded. Try again shortly.</p>;
  }
  if (history.runs.length === 0) {
    return <p className="text-sm">No runs in the last 24 hours.</p>;
  }
  return (
    <ol aria-label="Sandbox runs" className="divide-y divide-border">
      {history.runs.map((run) => {
        const queued = new Date(run.queuedAt).toLocaleString();
        return (
          <li key={run.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
            <StatusBadge run={run} />
            <span className="font-medium">Revision {run.revision}</span>
            <time dateTime={run.queuedAt} className="text-muted-foreground">
              {queued}
            </time>
            <button
              type="button"
              aria-label={`Open the run of revision ${run.revision}, ${statusText(run)}, queued ${queued}`}
              onClick={() => onOpen(run.id)}
              className={`ml-auto inline-flex h-8 items-center rounded-md border border-input bg-background px-3 text-sm font-medium ${focusRing}`}
            >
              Open
            </button>
          </li>
        );
      })}
    </ol>
  );
}
