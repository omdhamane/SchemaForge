/**
 * Table node (T050, FR-091). Header with the table name; one row per column with its type and
 * PK / NOT NULL / identity markers. The node is a labelled group ("Table customer, 4 columns,
 * primary key id") holding the canvas's roving tab stop when focused. Markers have text
 * equivalents for screen readers; color is never the only cue. T065 adds connection handles.
 *
 * Feature 006: names edit in place (double-click or F2; FR-016, FR-017), Enter in a column name
 * adds the next column (FR-018), PK/FK badges (contracts/layout.md §3), and a table menu (Rename,
 * Add column, Add relationship…, Move…, Delete table; Shift+F10 opens it).
 */
import { memo, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { KeyRound, MoreHorizontal } from "lucide-react";
import { useStore } from "zustand";
import type { TableFlowNode } from "@/app/canvasSelectors";
import { showTooltipFor, TOOLTIP_ID, tooltipStore } from "@/app/canvasTooltip";
import { addColumnAfter, discardPendingColumn, discardPendingColumnSoon } from "@/app/columnEntry";
import { commandRegistry, type CommandId } from "@/app/commands";
import { useEditor, useEditorStoreApi } from "@/app/store";
import { domIds, useUi, useUiStoreApi } from "@/app/ui";
import { useTableIssueHighlight } from "@/app/useIssueHighlight";
import { IssueBadge } from "@/components/validation/IssueBadge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { renameColumn } from "@/domain/commands/columnCommands";
import { renameTable } from "@/domain/commands/tableCommands";
import { formatDataType } from "@/domain/dataTypes";
import { InlineName } from "./InlineName";

/** Focuses a table node, or one of its column rows (already rendered: see `endEdit`). */
function focusOnCanvas(selector: string) {
  document.querySelector<HTMLElement>(selector)?.focus();
}

/** True when keyboard focus (not a click) put focus on `element`. */
function isKeyboardFocus(element: Element): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return true;
  }
}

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
  const editor = useEditorStoreApi();
  const ui = useUiStoreApi();
  const editing = useUi((s) => s.inlineEdit);
  const editingTable = editing?.kind === "table" && editing.id === table.id;
  const editingColumn = editing?.kind === "column" ? editing.id : null;
  // The revision before a column rename was committed (Enter then joins the new column to it).
  const revisionBefore = useRef<number | null>(null);
  const tableSelector = `[data-table-id="${table.id}"]`;
  const columnSelector = (id: string) => `[data-canvas-column-id="${id}"]`;
  const [menuOpen, setMenuOpen] = useState(false);
  /** Runs a table command for this table (the menu's items; feature 006, FR-021, FR-041). */
  const runForTable = (command: CommandId) => {
    editor.getState().select({ kind: "table", id: table.id });
    editor.getState().setFocusedTable(table.id);
    commandRegistry.run(command);
  };
  // Render the end of the edit before moving focus, within the same event, so the next key press
  // can't arrive first (feature 006).
  const endEdit = (refocus: boolean, selector = tableSelector) => {
    flushSync(() => ui.getState().setInlineEdit(null));
    if (refocus) focusOnCanvas(selector);
  };
  // Tooltip (key details) for the table or the column row under the pointer or keyboard focus.
  const described = useStore(tooltipStore, (s) => {
    const t = s.target;
    if (!t) return null;
    if (t.kind === "table") return t.id === table.id ? t.id : null;
    return t.kind === "column" && table.columns.some((c) => c.id === t.id) ? t.id : null;
  });
  /** The table node or column row an event is about, ignoring the name field and menu button. */
  const tooltipTarget = (target: EventTarget, node: HTMLElement) => {
    if (!(target instanceof HTMLElement)) return null;
    if (target !== node && target.closest("input, button")) return null;
    const row = target.closest<HTMLElement>("[data-canvas-column-id]");
    if (row && node.contains(row)) {
      return { kind: "column" as const, id: row.dataset.canvasColumnId!, element: row };
    }
    return { kind: "table" as const, id: table.id, element: node };
  };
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
    // The focused table also takes Shift+F10 / the context-menu key to open its menu (feature 006).
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      role="group"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={tabStop ? 0 : -1}
      data-region-focus={tabStop ? "" : undefined}
      data-table-id={table.id}
      data-issue-highlight={severity ?? undefined}
      aria-describedby={described === table.id ? TOOLTIP_ID : undefined}
      onPointerOver={(event) => {
        if (editing || menuOpen || event.buttons !== 0) return;
        const t = tooltipTarget(event.target, event.currentTarget);
        if (t) showTooltipFor(t.kind, t.id, t.element, "pointer");
      }}
      onPointerLeave={() => tooltipStore.getState().hideSoon("pointer")}
      onPointerDown={() => tooltipStore.getState().hide()}
      onFocus={(event) => {
        // Only the table itself or a column row; a click focuses too, but shows no tooltip.
        if (event.target !== event.currentTarget && !event.target.dataset.canvasColumnId) return;
        if (!isKeyboardFocus(event.target)) return;
        const t = tooltipTarget(event.target, event.currentTarget);
        if (t) showTooltipFor(t.kind, t.id, t.element, "focus");
      }}
      onBlur={() => tooltipStore.getState().hideSoon("focus")}
      onKeyDown={(event) => {
        // Shift+F10 or the context-menu key opens the table's menu (feature 006).
        if (event.target !== event.currentTarget) return;
        if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
          event.preventDefault();
          tooltipStore.getState().hide();
          setMenuOpen(true);
        }
      }}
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
      {editingTable ? (
        <div className="rounded-t-card bg-header px-2 py-1.5">
          <InlineName
            id={domIds.inlineName("table", table.id)}
            label="Table name"
            value={table.name}
            onCommit={(next) => {
              const result = editor.getState().dispatch(renameTable(table.id, next));
              return result.ok ? null : result.reason;
            }}
            onDone={(refocus) => endEdit(refocus)}
          />
        </div>
      ) : (
        <div className="flex items-center rounded-t-card bg-header text-header-foreground">
          <div
            className="min-w-0 flex-1 truncate px-3 py-2 text-sm font-semibold"
            onDoubleClick={(event) => {
              event.stopPropagation();
              ui.getState().setInlineEdit({ kind: "table", id: table.id });
            }}
          >
            {name}
          </div>
          <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger
              // One Tab stop per canvas: the menu is reached with Shift+F10 on the table, or the
              // pointer; every item is also a command in the palette.
              tabIndex={-1}
              aria-label={`Actions for table ${name}`}
              className="nodrag nopan mr-1 inline-flex size-6 shrink-0 items-center justify-center rounded hover:bg-header-hover focus-visible:outline-2 focus-visible:outline-focus-ring-on-dark"
            >
              <MoreHorizontal aria-hidden="true" className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuItem
                onSelect={() => ui.getState().setInlineEdit({ kind: "table", id: table.id })}
              >
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runForTable("column.add")}>
                Add column
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runForTable("relationship.createFrom")}>
                Add relationship…
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runForTable("table.moveDialog")}>
                Move…
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runForTable("table.delete")}>
                Delete table
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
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
              <li
                key={column.id}
                data-canvas-column-id={column.id}
                aria-describedby={described === column.id ? TOOLTIP_ID : undefined}
                // Focusable by pointer, so F2 can rename the column in place (FR-017).
                tabIndex={-1}
                className="flex items-center gap-2 px-3 py-1 text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
              >
                <span className="flex w-4 justify-center" aria-hidden="true">
                  {inPk ? <KeyRound className="size-3.5 text-sf-amber-text" /> : null}
                </span>
                {editingColumn === column.id ? (
                  <InlineName
                    key={column.id}
                    className="min-w-0 flex-1"
                    id={domIds.inlineName("column", column.id)}
                    label={`Column name of ${name}`}
                    value={column.name}
                    onCommit={(next) => {
                      revisionBefore.current = editor.getState().revision;
                      const result = editor.getState().dispatch(renameColumn(column.id, next));
                      return result.ok ? null : result.reason;
                    }}
                    onEnter={() => {
                      const before = revisionBefore.current ?? editor.getState().revision;
                      revisionBefore.current = null;
                      const added = flushSync(() => {
                        const id = addColumnAfter(editor, column.id, before);
                        if (id) ui.getState().setInlineEdit({ kind: "column", id });
                        return id;
                      });
                      if (!added) endEdit(true, columnSelector(column.id));
                    }}
                    onEscape={() => {
                      const previous = discardPendingColumn(editor, column.id);
                      endEdit(
                        true,
                        previous ? columnSelector(previous) : columnSelector(column.id),
                      );
                    }}
                    onDone={(refocus) => {
                      if (!refocus) discardPendingColumnSoon(editor, column.id);
                      endEdit(refocus, columnSelector(column.id));
                    }}
                  />
                ) : (
                  <span
                    className={`min-w-0 flex-1 truncate ${inPk ? "font-semibold" : ""}`}
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      ui.getState().setInlineEdit({ kind: "column", id: column.id });
                    }}
                  >
                    {column.name || "(unnamed)"}
                  </span>
                )}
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
