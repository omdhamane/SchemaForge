/**
 * Table node (T050, FR-091). Header with the table name; one row per column with its type and
 * PK / NOT NULL / identity markers. The node is a labelled group ("Table customer, 4 columns,
 * primary key id") holding the canvas's roving tab stop when focused. Markers have text
 * equivalents for screen readers; color is never the only cue. T065 adds connection handles.
 */
import { memo, useMemo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { KeyRound } from "lucide-react";
import type { TableFlowNode } from "@/app/canvasSelectors";
import { useEditor } from "@/app/store";
import { useTableIssueHighlight } from "@/app/useIssueHighlight";
import { IssueBadge } from "@/components/validation/IssueBadge";
import { formatDataType } from "@/domain/dataTypes";

/** PK and FK badges: amber text on an amber tint (contracts/layout.md §3). */
const keyBadge = "rounded bg-sf-amber/15 px-1 font-semibold text-sf-amber-text";

function TableNodeComponent({ data }: NodeProps<TableFlowNode>) {
  const { table, label, tabStop, selected } = data;
  const pk = new Set(table.primaryKey?.columnIds ?? []);
  // Columns of this table that reference another table (the FK badge, contracts/layout.md §3).
  const foreignKeys = useEditor((s) => s.model.schema.foreignKeys);
  const fk = useMemo(
    () =>
      new Set(
        foreignKeys.filter((f) => f.childTableId === table.id).flatMap((f) => f.childColumnIds),
      ),
    [foreignKeys, table.id],
  );
  const name = table.name || "(unnamed)";
  // Highlight while the selection is a validation issue's target in this table (T083).
  const severity = useTableIssueHighlight(table.id);
  const ring =
    severity === "error"
      ? "ring-2 ring-error"
      : severity === "warning"
        ? "ring-2 ring-warning"
        : "";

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
      data-issue-highlight={severity ?? undefined}
      className={[
        "w-64 rounded-card border bg-surface text-ink shadow-card",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        selected ? "border-2 border-focus-ring" : "border-card-border",
        ring,
      ].join(" ")}
    >
      <Handle
        type="target"
        position={Position.Left}
        data-handle="target"
        aria-hidden="true"
        className="size-3! border-2! border-sf-white! bg-sf-navy!"
      />
      <Handle
        type="source"
        position={Position.Right}
        data-handle="source"
        aria-hidden="true"
        className="size-3! border-2! border-sf-white! bg-sf-navy!"
      />
      <div className="truncate rounded-t-card bg-header px-3 py-2 text-sm font-semibold text-header-foreground">
        {name}
      </div>
      {severity ? (
        <div className="px-3 pt-1.5">
          <IssueBadge severity={severity} />
        </div>
      ) : null}
      {table.columns.length === 0 ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">No columns</p>
      ) : (
        <ul aria-label={`Columns of ${name}`} className="divide-y divide-border">
          {table.columns.map((column) => {
            const inPk = pk.has(column.id);
            return (
              <li key={column.id} className="flex items-center gap-2 px-3 py-1 text-xs">
                <span className="flex w-4 justify-center" aria-hidden="true">
                  {inPk ? <KeyRound className="size-3.5 text-sf-amber-text" /> : null}
                </span>
                <span className={`min-w-0 flex-1 truncate ${inPk ? "font-semibold" : ""}`}>
                  {column.name || "(unnamed)"}
                </span>
                <span className="shrink-0 font-mono text-muted-foreground">
                  {formatDataType(column)}
                </span>
                <span className="flex shrink-0 gap-1">
                  {inPk ? (
                    <>
                      <span aria-hidden="true" className={keyBadge}>
                        PK
                      </span>
                      <span className="sr-only">primary key</span>
                    </>
                  ) : null}
                  {fk.has(column.id) ? (
                    <>
                      <span aria-hidden="true" className={keyBadge}>
                        FK
                      </span>
                      <span className="sr-only">foreign key</span>
                    </>
                  ) : null}
                  {!column.nullable ? (
                    <abbr
                      title="NOT NULL"
                      className="rounded bg-muted px-1 font-medium no-underline"
                    >
                      NN
                    </abbr>
                  ) : null}
                  {column.identity ? (
                    <abbr
                      title="Identity"
                      className="rounded bg-muted px-1 font-medium no-underline"
                    >
                      ID
                    </abbr>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export const TableNode = memo(TableNodeComponent);
