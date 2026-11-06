/**
 * Table node — Phase 2 placeholder (T032). Renders the table name and column names with the
 * accessible name and roving tab stop. T050 replaces it with the full node (types, PK/NN/identity
 * markers, column list semantics) and T065 adds connection handles.
 */
import { memo } from "react";
import type { NodeProps } from "@xyflow/react";
import type { TableFlowNode } from "@/app/canvasSelectors";

function TableNodeComponent({ data }: NodeProps<TableFlowNode>) {
  const { table, label, tabStop, selected } = data;
  return (
    // Roving tabindex on a labelled group is required by contracts/ui-commands.md: the canvas is a
    // composite widget whose focusable items are tables (one Tab stop, arrow keys move focus).
    <div
      role="group"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={tabStop ? 0 : -1}
      data-region-focus={tabStop ? "" : undefined}
      data-table-id={table.id}
      className={[
        "min-w-48 rounded-md border bg-surface text-ink shadow-sm",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        selected ? "border-focus-ring" : "border-sf-input-border",
      ].join(" ")}
    >
      <div className="rounded-t-md bg-header px-3 py-1.5 text-sm font-semibold text-header-foreground">
        {table.name || "(unnamed)"}
      </div>
      <ul className="px-3 py-1.5 text-xs">
        {table.columns.map((column) => (
          <li key={column.id} className="py-0.5">
            {column.name || "(unnamed)"}
          </li>
        ))}
      </ul>
    </div>
  );
}

export const TableNode = memo(TableNodeComponent);
