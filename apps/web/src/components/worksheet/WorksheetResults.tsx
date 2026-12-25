/**
 * The worksheet's results grid (feature 018; FR-052, FR-054): columns with their PostgreSQL types,
 * the rows (null shown as NULL, distinct from the text 'NULL'), the row count, the time and any
 * truncation notice. The scroll region is focusable and labelled so keyboard users can scroll it.
 */
import type { WorksheetResult } from "@/app/worksheet/worksheetApi";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The visible rows are capped; the count says how many came back. */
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

export function WorksheetResults({
  result,
  maxRows,
  maxBytes,
}: {
  result: WorksheetResult;
  maxRows: number;
  maxBytes: number;
}) {
  const shown = result.rows.slice(0, SHOWN_ROWS);
  return (
    <section aria-label="Results" className="flex flex-col gap-1">
      <p className="text-sm font-medium">
        {resultSummary(result, maxRows, maxBytes)}
        {result.rows.length > SHOWN_ROWS
          ? ` The first ${SHOWN_ROWS.toLocaleString()} are listed here.`
          : null}
      </p>
      <div
        role="region"
        aria-label="Result rows"
        // A scrolling region must be reachable by keyboard (axe scrollable-region-focusable).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className={`max-h-80 overflow-auto rounded-md border border-sf-divider ${focusRing}`}
      >
        <table className="w-full border-collapse font-mono text-xs text-ink">
          <thead className="sticky top-0 bg-sf-surface-muted">
            <tr>
              {result.columns.map((column, index) => (
                <th key={index} scope="col" className="px-2 py-1 text-left font-semibold">
                  <span className="block">{column.name}</span>
                  <span className="block font-normal text-muted-foreground">{column.type}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, r) => (
              <tr key={r} className="border-t border-sf-divider">
                {row.map((value, c) => (
                  <td key={c} className="whitespace-pre px-2 py-0.5 align-top">
                    {value === null ? (
                      <span className="italic text-muted-foreground">NULL</span>
                    ) : (
                      value
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
