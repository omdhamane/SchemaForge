/** A run's status badge (feature 005; contracts/editor-ui.md §2). */
import { statusText } from "@/app/sandbox/runStore";
import type { RunDetail } from "@/app/sandbox/sandboxApi";

/** Badge colours: token pairs tested for contrast on the surface. */
const BADGE_CLASS: Record<RunDetail["status"], string> = {
  queued: "text-muted-foreground",
  running: "text-link",
  succeeded: "text-success",
  failed: "text-error",
  timedOut: "text-warning",
  cancelled: "text-muted-foreground",
};

export function StatusBadge({
  run,
}: {
  run: Pick<RunDetail, "status" | "queuePosition" | "limitReached">;
}) {
  return (
    <span
      data-status={run.status}
      className={`inline-flex items-center rounded-md border border-border bg-surface px-2 py-0.5 text-sm font-semibold ${BADGE_CLASS[run.status]}`}
    >
      {statusText(run)}
    </span>
  );
}
