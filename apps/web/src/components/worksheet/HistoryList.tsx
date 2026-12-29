/** The page's query history (feature 019; FR-012): newest first; activating one opens a tab. */
import type { HistoryEntry } from "@/app/worksheet/worksheetStore";
import { StatusChip } from "./ResultsGrid";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring";

export function HistoryList({
  history,
  onReopen,
}: {
  history: HistoryEntry[];
  onReopen(id: string): void;
}) {
  if (history.length === 0)
    return (
      <p className="p-4 text-sm text-muted-foreground">
        Queries you run on this page appear here. They aren&apos;t saved.
      </p>
    );
  return (
    <ul
      aria-label="Query history"
      className="min-h-0 flex-1 divide-y divide-sf-divider overflow-auto"
    >
      {history.map((entry) => (
        <li key={entry.id}>
          <button
            type="button"
            onClick={() => onReopen(entry.id)}
            className={`flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted ${focusRing}`}
          >
            <StatusChip status={entry.status} />
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink">
              {entry.sql.replace(/\s+/g, " ")}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {entry.rowCount !== null
                ? `${entry.rowCount.toLocaleString()} ${entry.rowCount === 1 ? "row" : "rows"} · `
                : entry.errorCode
                  ? `${entry.errorCode} · `
                  : ""}
              {entry.durationMs !== null ? `${entry.durationMs.toLocaleString()} ms · ` : ""}
              <time dateTime={new Date(entry.startedAt).toISOString()}>
                {new Date(entry.startedAt).toLocaleTimeString()}
              </time>
            </span>
            <span className="sr-only">Open in a new worksheet</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
