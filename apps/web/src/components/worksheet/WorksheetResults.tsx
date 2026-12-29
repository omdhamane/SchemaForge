/**
 * The worksheet's results (feature 018; FR-052, FR-054): a WAI-ARIA grid of the rows that came
 * back, with each column's type and type icon (null shown as NULL, distinct from the text 'NULL').
 *
 * - Sort: a column header sorts the loaded rows (no new query), NULL last.
 * - Copy: select a cell (click, or move with the arrow keys), then Copy cell or Copy row, or
 *   Ctrl/Cmd+C (cell) and Ctrl/Cmd+Shift+C (row).
 * - Column stats: a side panel for the selected cell's column (nulls, distinct, min, max, mean,
 *   most frequent values), computed from the loaded rows.
 */
import { ArrowDown, ArrowUp, ArrowUpDown, ChartColumn, Copy, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  columnStats,
  rowText,
  sortOrder,
  typeFamily,
  type SortDirection,
} from "@/app/worksheet/results";
import type { WorksheetResult } from "@/app/worksheet/worksheetApi";
import { TypeIcon } from "./TypeIcon";
import { toolButton } from "./styles";

/** The rows the grid lists; the status bar says how many came back. */
export const SHOWN_ROWS = 1000;

export function resultSummary(result: WorksheetResult, maxRows: number, maxBytes: number): string {
  const rows = `${result.rowCount.toLocaleString()} ${result.rowCount === 1 ? "row" : "rows"}`;
  const time = `${result.elapsedMs.toLocaleString()} ms`;
  const notice =
    result.truncated === "rows"
      ? ` Only the first ${maxRows.toLocaleString()} rows are shown.`
      : result.truncated === "bytes"
        ? ` The result was cut off at ${Math.round(maxBytes / (1024 * 1024))} MB.`
        : "";
  return `${rows} · ${time}.${notice}`;
}

function useSort(result: WorksheetResult) {
  const [sort, setSort] = useState<{ column: number; direction: SortDirection } | null>(null);
  const order = useMemo(() => {
    if (!sort) return result.rows.map((_, i) => i);
    const column = result.columns[sort.column];
    return sortOrder(result.rows, sort.column, typeFamily(column?.type ?? ""), sort.direction);
  }, [result, sort]);
  const cycle = (column: number) =>
    setSort((current) =>
      current?.column !== column
        ? { column, direction: "ascending" }
        : current.direction === "ascending"
          ? { column, direction: "descending" }
          : null,
    );
  return { sort, order, cycle };
}

const formatNumber = (n: number) =>
  Number.isInteger(n)
    ? n.toLocaleString()
    : n.toLocaleString(undefined, { maximumFractionDigits: 4 });

function ColumnStatsPanel({
  result,
  column,
  onClose,
}: {
  result: WorksheetResult;
  column: number;
  onClose(): void;
}) {
  const info = result.columns[column]!;
  const stats = useMemo(
    () => columnStats(result.rows, column, typeFamily(info.type)),
    [result, column, info.type],
  );
  const percent = stats.count ? Math.round((stats.nulls / stats.count) * 1000) / 10 : 0;
  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-3 py-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="truncate text-right font-mono" title={value}>
        {value}
      </dd>
    </div>
  );
  return (
    <aside
      aria-label={`Column stats for ${info.name}`}
      className="flex w-64 shrink-0 flex-col overflow-auto border-l border-sf-divider bg-surface"
    >
      <div className="flex items-center gap-2 border-b border-sf-divider px-3 py-2">
        <TypeIcon type={info.type} />
        <h3 className="min-w-0 flex-1 truncate font-mono text-body-sm font-semibold">
          {info.name}
        </h3>
        <button
          type="button"
          aria-label="Close column stats"
          className={toolButton}
          onClick={onClose}
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </div>
      <dl className="divide-y divide-sf-divider px-3 py-1 text-body-sm text-ink">
        {row("Type", info.type)}
        {row("Rows", stats.count.toLocaleString())}
        {row("Nulls", `${stats.nulls.toLocaleString()} (${percent}%)`)}
        {row("Distinct", stats.distinct.toLocaleString())}
        {row("Min", stats.min ?? "—")}
        {row("Max", stats.max ?? "—")}
        {stats.mean !== null ? row("Mean", formatNumber(stats.mean)) : null}
      </dl>
      {stats.top.length > 0 ? (
        <div className="px-3 pt-2 pb-3">
          <h4 className="text-caption font-semibold text-muted-foreground">Most frequent</h4>
          <ol className="mt-1 flex flex-col gap-1 text-body-sm">
            {stats.top.map((entry) => (
              <li key={entry.value} className="flex justify-between gap-3">
                <span className="truncate font-mono" title={entry.value}>
                  {entry.value}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {entry.count.toLocaleString()}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <p className="mt-auto border-t border-sf-divider px-3 py-2 text-caption text-muted-foreground">
        From the {stats.count.toLocaleString()} loaded rows.
      </p>
    </aside>
  );
}

export function WorksheetResults({
  result,
  onAnnounce,
  onOrder,
}: {
  result: WorksheetResult;
  onAnnounce(message: string): void;
  /** The display order changed (for Download CSV). */
  onOrder(order: number[]): void;
}) {
  const { sort, order, cycle } = useSort(result);
  const [cell, setCell] = useState<{ row: number; column: number }>({ row: -1, column: 0 });
  const [statsOpen, setStatsOpen] = useState(false);
  const grid = useRef<HTMLTableElement>(null);
  const gridId = useId();
  const shown = order.slice(0, SHOWN_ROWS);
  useEffect(() => onOrder(order), [order, onOrder]);
  const columns = result.columns.length;
  const selectedRow = cell.row >= 0 ? result.rows[shown[cell.row]!] : undefined;

  const focusCell = (row: number, column: number) => {
    const r = Math.max(-1, Math.min(shown.length - 1, row));
    const c = Math.max(0, Math.min(columns - 1, column));
    setCell({ row: r, column: c });
    const selector = r < 0 ? `[data-head="${c}"]` : `[data-cell="${r}:${c}"]`;
    grid.current?.querySelector<HTMLElement>(selector)?.focus();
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
    if (!selectedRow) return;
    void copy(selectedRow[cell.column] ?? "", "cell");
  };
  const copyRow = () => {
    if (!selectedRow) return;
    void copy(rowText(selectedRow), "row");
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "c") {
      event.preventDefault();
      if (event.shiftKey) copyRow();
      else copyCell();
      return;
    }
    const { row, column } = cell;
    const moves: Record<string, () => void> = {
      ArrowDown: () => focusCell(row + 1, column),
      ArrowUp: () => focusCell(row - 1, column),
      ArrowRight: () => focusCell(row, column + 1),
      ArrowLeft: () => focusCell(row, column - 1),
      PageDown: () => focusCell(row + 10, column),
      PageUp: () => focusCell(Math.max(0, row - 10), column),
      Home: () => (mod ? focusCell(-1, 0) : focusCell(row, 0)),
      End: () => (mod ? focusCell(shown.length - 1, columns - 1) : focusCell(row, columns - 1)),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  };

  const ariaSort = (index: number) => (sort?.column === index ? sort.direction : ("none" as const));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-sf-divider px-2 py-1">
        <button type="button" className={toolButton} disabled={!selectedRow} onClick={copyCell}>
          <Copy aria-hidden="true" className="size-3.5" />
          Copy cell
        </button>
        <button type="button" className={toolButton} disabled={!selectedRow} onClick={copyRow}>
          <Copy aria-hidden="true" className="size-3.5" />
          Copy row
        </button>
        <button
          type="button"
          className={toolButton}
          aria-pressed={statsOpen}
          disabled={columns === 0}
          onClick={() => setStatsOpen((open) => !open)}
        >
          <ChartColumn aria-hidden="true" className="size-3.5" />
          Column stats
        </button>
        {result.rows.length > SHOWN_ROWS ? (
          <span className="ml-auto text-caption text-muted-foreground">
            Listing the first {SHOWN_ROWS.toLocaleString()} of {result.rows.length.toLocaleString()}{" "}
            loaded rows. Sorting and Download CSV use all of them.
          </span>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1">
        <div
          role="region"
          aria-label="Result rows"
          className="min-h-0 min-w-0 flex-1 overflow-auto"
        >
          <table
            ref={grid}
            id={gridId}
            role="grid"
            aria-label="Query results"
            aria-rowcount={shown.length + 1}
            aria-colcount={columns}
            onKeyDown={onKeyDown}
            className="border-collapse font-mono text-xs text-ink"
          >
            <thead className="sticky top-0 z-10 bg-sf-surface-muted">
              <tr role="row" aria-rowindex={1}>
                {result.columns.map((column, index) => (
                  <th
                    key={index}
                    role="columnheader"
                    scope="col"
                    aria-sort={ariaSort(index)}
                    aria-colindex={index + 1}
                    className="border-r border-b border-sf-divider p-0 text-left font-semibold"
                  >
                    <button
                      type="button"
                      data-head={index}
                      tabIndex={cell.row === -1 && cell.column === index ? 0 : -1}
                      onClick={() => {
                        setCell({ row: -1, column: index });
                        cycle(index);
                      }}
                      onFocus={() => setCell({ row: -1, column: index })}
                      className="flex w-full items-center gap-1.5 px-2 py-1 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
                    >
                      <TypeIcon type={column.type} />
                      <span className="flex flex-col text-left">
                        <span>{column.name}</span>
                        <span className="font-normal text-muted-foreground">{column.type}</span>
                      </span>
                      <span className="ml-auto pl-2 text-muted-foreground">
                        {sort?.column === index ? (
                          sort.direction === "ascending" ? (
                            <ArrowUp aria-hidden="true" className="size-3" />
                          ) : (
                            <ArrowDown aria-hidden="true" className="size-3" />
                          )
                        ) : (
                          <ArrowUpDown aria-hidden="true" className="size-3 opacity-60" />
                        )}
                      </span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((rowIndex, r) => {
                const row = result.rows[rowIndex]!;
                return (
                  <tr key={rowIndex} role="row" aria-rowindex={r + 2} className="hover:bg-muted/60">
                    {row.map((value, c) => {
                      const selected = cell.row === r && cell.column === c;
                      return (
                        <td
                          key={c}
                          role="gridcell"
                          data-cell={`${r}:${c}`}
                          aria-colindex={c + 1}
                          aria-selected={selected}
                          tabIndex={selected ? 0 : -1}
                          onClick={() => setCell({ row: r, column: c })}
                          onFocus={() => setCell({ row: r, column: c })}
                          className={[
                            "max-w-96 truncate border-r border-b border-sf-divider px-2 py-0.5 align-top whitespace-pre",
                            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
                            selected ? "bg-sf-surface-muted" : "",
                          ].join(" ")}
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
                );
              })}
            </tbody>
          </table>
          {result.rows.length === 0 ? (
            <p className="px-3 py-2 text-body-sm text-muted-foreground">
              The query returned no rows.
            </p>
          ) : null}
        </div>
        {statsOpen && columns > 0 ? (
          <ColumnStatsPanel
            result={result}
            column={Math.min(cell.column, columns - 1)}
            onClose={() => setStatsOpen(false)}
          />
        ) : null}
      </div>
    </div>
  );
}
