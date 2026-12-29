/**
 * The worksheet's status bar (status chip, rows, duration, truncation badge, Download CSV), its
 * Query details panel and its History panel (every query run on this page, newest first).
 */
import { CircleCheck, CircleSlash, CircleX, Download, LoaderCircle } from "lucide-react";
import type { QueryRecord, QueryStatus } from "@/app/worksheet/worksheetStore";
import type { WorksheetResult } from "@/app/worksheet/worksheetApi";
import { secondaryButton, toolButton } from "./styles";

const STATUS: Record<QueryStatus, { label: string; className: string; Icon: typeof CircleCheck }> =
  {
    running: {
      label: "Running",
      className: "border-sf-blue text-sf-blue-text",
      Icon: LoaderCircle,
    },
    succeeded: { label: "Succeeded", className: "border-success text-success", Icon: CircleCheck },
    failed: { label: "Failed", className: "border-error text-error", Icon: CircleX },
    cancelled: {
      label: "Cancelled",
      className: "border-sf-input-border text-muted-foreground",
      Icon: CircleSlash,
    },
  };

export function StatusChip({ status }: { status: QueryStatus }) {
  const { label, className, Icon } = STATUS[status];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border bg-surface px-2 py-0.5 text-caption font-medium ${className}`}
    >
      <Icon
        aria-hidden="true"
        className={`size-3 ${status === "running" ? "motion-safe:animate-spin" : ""}`}
      />
      {label}
    </span>
  );
}

export const formatDuration = (ms: number | null) =>
  ms === null ? "—" : ms < 1000 ? `${ms.toLocaleString()} ms` : `${(ms / 1000).toFixed(2)} s`;

export function StatusBar({
  record,
  result,
  maxRows,
  maxBytes,
  onDownload,
}: {
  record: QueryRecord | null;
  result: WorksheetResult | null;
  maxRows: number;
  maxBytes: number;
  onDownload(): void;
}) {
  if (!record) {
    return (
      <div className="flex h-9 shrink-0 items-center border-t border-sf-divider bg-sf-surface-muted px-3 text-caption text-muted-foreground">
        Run a query to see its results.
      </div>
    );
  }
  const truncated =
    result?.truncated === "rows"
      ? `Truncated: first ${maxRows.toLocaleString()} rows`
      : result?.truncated === "bytes"
        ? `Truncated at ${Math.round(maxBytes / (1024 * 1024))} MB`
        : null;
  return (
    <div
      aria-label="Query status"
      role="group"
      className="flex h-9 shrink-0 items-center gap-3 border-t border-sf-divider bg-sf-surface-muted px-3 text-caption text-ink"
    >
      <StatusChip status={record.status} />
      {result ? (
        <span>
          {result.rowCount.toLocaleString()} {result.rowCount === 1 ? "row" : "rows"}
        </span>
      ) : null}
      <span>{formatDuration(record.elapsedMs)}</span>
      {truncated ? (
        <span className="rounded-full border border-sf-amber bg-surface px-2 py-0.5 font-medium text-sf-amber-text">
          {truncated}
        </span>
      ) : null}
      {result ? (
        <button
          type="button"
          className={`${toolButton} ml-auto`}
          onClick={onDownload}
          disabled={result.columns.length === 0}
        >
          <Download aria-hidden="true" className="size-3.5" />
          Download CSV
        </button>
      ) : null}
    </div>
  );
}

export function QueryDetails({ record }: { record: QueryRecord | null }) {
  if (!record) {
    return (
      <p className="p-3 text-body-sm text-muted-foreground">
        Details of this worksheet&apos;s last query appear here.
      </p>
    );
  }
  const row = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-[10rem_1fr] gap-3 py-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
  return (
    <div className="p-3">
      <dl className="divide-y divide-sf-divider text-body-sm text-ink">
        {row("Status", <StatusChip status={record.status} />)}
        {row("Query ID", <span className="font-mono">{record.queryId}</span>)}
        {row("Worksheet", record.tabName)}
        {row("Revision", String(record.revision))}
        {row("Started", new Date(record.startedAt).toLocaleString())}
        {row("Duration", formatDuration(record.elapsedMs))}
        {record.rowCount !== null ? row("Rows", record.rowCount.toLocaleString()) : null}
        {record.columnCount !== null ? row("Columns", record.columnCount.toLocaleString()) : null}
        {record.truncated
          ? row("Truncated", record.truncated === "rows" ? "By rows" : "By size")
          : null}
        {record.error
          ? row("Error code", <span className="font-mono">{record.error.code}</span>)
          : null}
        {record.error ? row("Message", record.error.message) : null}
        {record.error?.reason ? row("Reason", record.error.reason) : null}
        {record.error?.position
          ? row(
              "Position",
              `Line ${record.error.position.line}, column ${record.error.position.column}`,
            )
          : null}
        {row(
          "SQL",
          <pre className="max-h-48 overflow-auto rounded-input bg-sf-surface-muted p-2 font-mono text-xs whitespace-pre-wrap">
            {record.sql}
          </pre>,
        )}
      </dl>
    </div>
  );
}

export function QueryHistory({
  history,
  onOpen,
}: {
  history: readonly QueryRecord[];
  onOpen(record: QueryRecord): void;
}) {
  if (history.length === 0) {
    return (
      <p className="p-3 text-body-sm text-muted-foreground">
        Queries you run on this page are listed here. They are kept until you leave SchemaForge.
      </p>
    );
  }
  return (
    <div>
      <table className="w-full border-collapse text-body-sm text-ink">
        <caption className="sr-only">Queries run on this page, newest first</caption>
        <thead className="sticky top-0 bg-sf-surface-muted text-left">
          <tr>
            {["Status", "Started", "Duration", "Rows", "Worksheet", "SQL", "Action"].map((h) => (
              <th
                key={h}
                scope="col"
                className="border-b border-sf-divider px-2 py-1 font-semibold"
              >
                {h === "Action" ? <span className="sr-only">Action</span> : h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {history.map((record) => (
            <tr key={record.queryId} className="border-b border-sf-divider">
              <td className="px-2 py-1">
                <StatusChip status={record.status} />
              </td>
              <td className="px-2 py-1 whitespace-nowrap">
                {new Date(record.startedAt).toLocaleTimeString()}
              </td>
              <td className="px-2 py-1 whitespace-nowrap">{formatDuration(record.elapsedMs)}</td>
              <td className="px-2 py-1">{record.rowCount?.toLocaleString() ?? "—"}</td>
              <td className="max-w-40 truncate px-2 py-1">{record.tabName}</td>
              <td className="max-w-md truncate px-2 py-1 font-mono text-xs" title={record.sql}>
                {record.sql}
              </td>
              <td className="px-2 py-1 text-right">
                <button
                  type="button"
                  className={secondaryButton}
                  aria-label={`Open in a new worksheet: ${record.sql.slice(0, 80)}`}
                  onClick={() => onOpen(record)}
                >
                  Open
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
