/**
 * The worksheet's results (feature 019; FR-009, FR-010): a grid with a type icon per column,
 * client-side sort of the loaded rows (header button, `aria-sort`), a selected cell to copy (the
 * arrow keys move it while the rows region has focus; Ctrl/Cmd+C copies the cell, Shift adds the
 * row), a column stats panel of the loaded rows, and a status bar with the status chip, rows,
 * duration, a Truncated badge and Download CSV. NULL reads as NULL, distinct from the text 'NULL'.
 */
import { ArrowDown, ArrowUp, ArrowUpDown, ChartColumn, Copy, Download, X } from "lucide-react";
import { useMemo, useState, type KeyboardEvent } from "react";
import { downloadBlob } from "@/app/export/download";
import {
  columnStats,
  SHOWN_ROWS,
  sortRows,
  toCsv,
  toTsv,
  truncationText,
  type Cell,
  type SortDirection,
} from "@/app/worksheet/resultTools";
import type { WorksheetResult } from "@/app/worksheet/worksheetApi";
import type { QueryDetails } from "@/app/worksheet/worksheetStore";
import { TypeIcon } from "./TypeIcon";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring";
export const smallButton = `inline-flex h-7 items-center gap-1.5 rounded-md border border-input bg-background px-2 text-xs font-medium text-ink hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`;

type Status = QueryDetails["status"];

/** The label stays ink on the page background (contrast anywhere); the colour is in the dot. */
const CHIP: Record<Status, { label: string; border: string; dot: string }> = {
  running: { label: "Running", border: "border-sf-blue-text", dot: "bg-sf-blue-text" },
  succeeded: { label: "Succeeded", border: "border-sf-teal-text", dot: "bg-sf-teal-text" },
  failed: { label: "Failed", border: "border-error", dot: "bg-error" },
  cancelled: { label: "Cancelled", border: "border-sf-amber-text", dot: "bg-sf-amber-text" },
};

export function StatusChip({ status }: { status: Status }) {
  const chip = CHIP[status];
  return (
    <span
      data-testid="status-chip"
      className={`inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-xs font-semibold bg-background text-ink ${chip.border}`}
    >
      <span aria-hidden="true" className={`size-2 rounded-full ${chip.dot}`} />
      {chip.label}
    </span>
  );
}

export function StatusBar({
  status,
  result,
  durationMs,
  maxRows,
  maxBytes,
  fileName,
}: {
  status: Status | null;
  result: WorksheetResult | null;
  durationMs: number | null;
  maxRows: number;
  maxBytes: number;
  fileName: string;
}) {
  const truncated = result ? truncationText(result, maxRows, maxBytes) : "";
  return (
    <div
      data-testid="status-bar"
      className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-sf-divider bg-sf-surface-muted px-3 py-1 text-xs text-muted-foreground"
    >
      {status ? <StatusChip status={status} /> : <span>No query run yet.</span>}
      {result ? (
        <span>
          <span className="font-medium text-ink">{result.rowCount.toLocaleString()}</span>{" "}
          {result.rowCount === 1 ? "row" : "rows"}
        </span>
      ) : null}
      {result ? <span>{result.elapsedMs.toLocaleString()} ms</span> : null}
      {!result && durationMs !== null ? <span>{durationMs.toLocaleString()} ms</span> : null}
      {truncated ? (
        <span
          title={truncated}
          className="inline-flex h-5 items-center rounded border border-sf-amber-text px-1.5 font-semibold text-sf-amber-text"
        >
          Truncated
          <span className="sr-only">: {truncated}</span>
        </span>
      ) : null}
      {result ? (
        <button
          type="button"
          className={`${smallButton} ml-auto`}
          onClick={() =>
            downloadBlob(new Blob([toCsv(result, result.rows)], { type: "text/csv" }), fileName)
          }
        >
          <Download aria-hidden="true" className="size-3.5" />
          Download CSV
        </button>
      ) : null}
    </div>
  );
}

function StatsPanel({
  result,
  column,
  onClose,
}: {
  result: WorksheetResult;
  column: number;
  onClose(): void;
}) {
  const meta = result.columns[column]!;
  const stats = useMemo(
    () => columnStats(result.rows, column, meta.type),
    [result.rows, column, meta.type],
  );
  const rows: Array<[string, string]> = [
    ["Type", meta.type],
    ["Loaded rows", stats.rows.toLocaleString()],
    ["Nulls", stats.nulls.toLocaleString()],
    ["Distinct", stats.distinct.toLocaleString()],
    ["Min", stats.min ?? "—"],
    ["Max", stats.max ?? "—"],
  ];
  return (
    <aside
      aria-label={`Column stats: ${meta.name}`}
      className="flex w-64 shrink-0 flex-col overflow-auto border-l border-sf-divider bg-surface"
    >
      <div className="flex items-center gap-2 border-b border-sf-divider px-3 py-2">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{meta.name}</h3>
        <button
          type="button"
          aria-label="Close column stats"
          onClick={onClose}
          className={`inline-flex size-6 items-center justify-center rounded hover:bg-muted ${focusRing}`}
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 p-3 text-xs">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="truncate font-mono text-ink" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="px-3 pb-3 text-xs text-muted-foreground">Of the rows loaded in this result.</p>
    </aside>
  );
}

export function ResultsGrid({
  result,
  onAnnounce,
}: {
  result: WorksheetResult;
  onAnnounce(message: string): void;
}) {
  const [sort, setSort] = useState<{ column: number; direction: SortDirection } | null>(null);
  const [stats, setStats] = useState<number | null>(null);
  const [selected, setSelected] = useState<{ row: number; column: number } | null>(null);

  const rows: Cell[][] = useMemo(() => {
    const base = result.rows;
    if (!sort) return base;
    return sortRows(base, sort.column, sort.direction, result.columns[sort.column]?.type ?? "");
  }, [result, sort]);
  const shown = rows.slice(0, SHOWN_ROWS);

  const cycleSort = (column: number) => {
    setSort((prev) => {
      if (!prev || prev.column !== column) return { column, direction: "ascending" };
      if (prev.direction === "ascending") return { column, direction: "descending" };
      return null;
    });
  };

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onAnnounce(`Copied the ${what}.`);
    } catch {
      onAnnounce(`The ${what} couldn't be copied.`);
    }
  };
  const copyCell = () => {
    if (!selected) return;
    const value = shown[selected.row]?.[selected.column] ?? null;
    void copy(value === null ? "NULL" : value, "cell");
  };
  const copyRow = () => {
    if (!selected) return;
    void copy(toTsv(shown[selected.row] ?? []), "row");
  };

  const select = (row: number, column: number) => {
    const r = Math.max(0, Math.min(shown.length - 1, row));
    const c = Math.max(0, Math.min(result.columns.length - 1, column));
    setSelected({ row: r, column: c });
    const value = shown[r]?.[c] ?? null;
    onAnnounce(`Row ${r + 1}, ${result.columns[c]?.name}: ${value === null ? "NULL" : value}`);
    queueMicrotask(() =>
      document
        .querySelector(`[data-cell="${r}:${c}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
    );
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (shown.length === 0) return;
    const at = selected ?? { row: -1, column: 0 };
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "c") {
      event.preventDefault();
      if (event.shiftKey) copyRow();
      else copyCell();
      return;
    }
    const moves: Record<string, [number, number]> = {
      ArrowDown: [1, 0],
      ArrowUp: [-1, 0],
      ArrowRight: [0, 1],
      ArrowLeft: [0, -1],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    select(at.row + move[0], at.column + move[1]);
  };

  return (
    <div className="flex min-h-0 flex-1">
      <section aria-label="Results" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-sf-divider px-3 py-1.5">
          <p className="text-xs text-muted-foreground">
            {rows.length > SHOWN_ROWS
              ? `Showing the first ${SHOWN_ROWS.toLocaleString()} of ${rows.length.toLocaleString()} loaded rows.`
              : `${rows.length.toLocaleString()} loaded ${rows.length === 1 ? "row" : "rows"}.`}
            {sort
              ? ` Sorted by ${result.columns[sort.column]?.name} (${sort.direction}), in this page only.`
              : ""}
          </p>
          <span className="ml-auto flex gap-1.5">
            <button type="button" className={smallButton} disabled={!selected} onClick={copyCell}>
              <Copy aria-hidden="true" className="size-3.5" />
              Copy cell
            </button>
            <button type="button" className={smallButton} disabled={!selected} onClick={copyRow}>
              <Copy aria-hidden="true" className="size-3.5" />
              Copy row
            </button>
          </span>
        </div>
        {/* The rows region handles arrow keys and copy while it has focus (see its help). */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
        <div
          role="region"
          aria-label="Result rows"
          aria-describedby="ws-grid-help"
          // A scrolling region must be reachable by keyboard (axe scrollable-region-focusable);
          // while it has focus, the arrow keys select a cell and Ctrl/Cmd+C copies it.
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          onKeyDown={onKeyDown}
          className={`min-h-0 flex-1 overflow-auto ${focusRing}`}
        >
          <p id="ws-grid-help" className="sr-only">
            Arrow keys select a cell. Ctrl+C copies the cell; Ctrl+Shift+C copies its row.
          </p>
          <table className="w-max min-w-full border-collapse font-mono text-xs text-ink">
            <thead className="sticky top-0 z-10 bg-sf-surface-muted">
              <tr>
                <th
                  scope="col"
                  className="w-10 border-r border-b border-sf-divider px-2 py-1 text-right font-normal text-muted-foreground"
                >
                  <span className="sr-only">Row</span>#
                </th>
                {result.columns.map((column, index) => {
                  const direction = sort?.column === index ? sort.direction : undefined;
                  const SortIcon =
                    direction === "ascending"
                      ? ArrowUp
                      : direction === "descending"
                        ? ArrowDown
                        : ArrowUpDown;
                  return (
                    <th
                      key={index}
                      scope="col"
                      aria-sort={direction ?? "none"}
                      className="border-r border-b border-sf-divider p-0 text-left align-top font-sans"
                    >
                      <div className="flex items-stretch">
                        <button
                          type="button"
                          onClick={() => cycleSort(index)}
                          className={`flex min-w-0 flex-1 items-start gap-1.5 px-2 py-1 text-left hover:bg-muted ${focusRing}`}
                        >
                          <TypeIcon type={column.type} />
                          <span className="min-w-0">
                            <span className="block font-semibold">{column.name}</span>
                            <span className="block font-normal text-muted-foreground">
                              {column.type}
                            </span>
                          </span>
                          <SortIcon
                            aria-hidden="true"
                            className="ml-auto size-3.5 shrink-0 text-muted-foreground"
                          />
                          <span className="sr-only">, sort</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Stats for ${column.name}`}
                          aria-pressed={stats === index}
                          onClick={() => setStats(stats === index ? null : index)}
                          className={`inline-flex w-7 items-center justify-center text-muted-foreground hover:bg-muted hover:text-ink aria-pressed:text-primary ${focusRing}`}
                        >
                          <ChartColumn aria-hidden="true" className="size-3.5" />
                        </button>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {shown.map((row, r) => (
                <tr key={r} className="hover:bg-muted/60">
                  <td className="border-r border-b border-sf-divider px-2 py-0.5 text-right text-muted-foreground">
                    {r + 1}
                  </td>
                  {row.map((value, c) => {
                    const isSelected = selected?.row === r && selected.column === c;
                    return (
                      // A pointer shortcut: the keyboard selects with the arrow keys.
                      <td
                        key={c}
                        data-cell={`${r}:${c}`}
                        onClick={() => select(r, c)}
                        className={`max-w-96 truncate border-r border-b border-sf-divider px-2 py-0.5 align-top whitespace-pre ${
                          isSelected ? "outline-2 -outline-offset-2 outline-primary" : ""
                        }`}
                      >
                        {value === null ? (
                          <span className="text-muted-foreground italic">NULL</span>
                        ) : (
                          value
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {result.rows.length === 0 ? (
            <p className="px-3 py-4 text-sm text-muted-foreground">No rows.</p>
          ) : null}
        </div>
      </section>
      {stats !== null && result.columns[stats] ? (
        <StatsPanel result={result} column={stats} onClose={() => setStats(null)} />
      ) : null}
    </div>
  );
}
