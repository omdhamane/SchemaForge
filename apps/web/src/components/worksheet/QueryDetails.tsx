/** Query details (feature 019; FR-011): what was sent, timings, rows, limits and any error. */
import type { ReactNode } from "react";
import type { WorksheetSession } from "@/app/worksheet/worksheetApi";
import type { QueryDetails, WorksheetTab } from "@/app/worksheet/worksheetStore";
import { StatusChip } from "./ResultsGrid";

const mb = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

export function QueryDetailsView({
  tab,
  limits,
}: {
  tab: WorksheetTab;
  limits: WorksheetSession["limits"] | null;
}) {
  const details: QueryDetails | null = tab.details;
  if (!details)
    return (
      <p className="p-4 text-sm text-muted-foreground">
        Run a query in this worksheet to see its details.
      </p>
    );
  const items: Array<[string, ReactNode]> = [
    ["Status", <StatusChip key="s" status={details.status} />],
    [
      "Query ID",
      <span key="q" className="font-mono">
        {details.queryId}
      </span>,
    ],
    ["Started", new Date(details.startedAt).toLocaleString()],
    [
      "Duration",
      details.durationMs === null ? "—" : `${details.durationMs.toLocaleString()} ms (browser)`,
    ],
    ["Database time", tab.result ? `${tab.result.elapsedMs.toLocaleString()} ms` : "—"],
    ["Rows", tab.result ? tab.result.rowCount.toLocaleString() : "—"],
    [
      "Truncated",
      tab.result?.truncated === "rows"
        ? "Yes, at the row limit"
        : tab.result?.truncated === "bytes"
          ? "Yes, at the size limit"
          : tab.result
            ? "No"
            : "—",
    ],
  ];
  return (
    // The panel scrolls, so it must be reachable by keyboard (axe scrollable-region-focusable).
    <div
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4 text-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring"
    >
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
        {items.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {tab.error && details.status !== "running" ? (
        <section aria-label="Error details" className="rounded-md border border-error p-3">
          <h3 className="font-medium text-error">
            {tab.error.code}
            {tab.error.position
              ? ` at line ${tab.error.position.line}, column ${tab.error.position.column}`
              : ""}
          </h3>
          <p className="mt-1 text-ink">{tab.error.message}</p>
          {tab.error.reason ? (
            <p className="mt-1 text-xs text-muted-foreground">Reason: {tab.error.reason}</p>
          ) : null}
        </section>
      ) : null}
      <section aria-label="SQL sent">
        <h3 className="mb-1 font-medium">SQL</h3>
        <pre className="max-h-48 overflow-auto rounded-md border border-sf-divider bg-sf-surface-muted p-2 font-mono text-xs whitespace-pre-wrap text-ink">
          {details.sql}
        </pre>
      </section>
      {limits ? (
        <section aria-label="Limits applied">
          <h3 className="mb-1 font-medium">Limits applied</h3>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-1 text-xs text-muted-foreground">
            <li>Timeout: {limits.timeoutMs / 1000} s</li>
            <li>Rows: {limits.maxRows.toLocaleString()}</li>
            <li>Result size: {mb(limits.maxBytes)}</li>
            <li>Query size: {Math.round(limits.maxQueryBytes / 1024)} KB</li>
            <li>Queries per hour: {limits.queriesPerHour}</li>
            <li>Concurrent queries: {limits.concurrentPerUser}</li>
          </ul>
        </section>
      ) : null}
    </div>
  );
}
