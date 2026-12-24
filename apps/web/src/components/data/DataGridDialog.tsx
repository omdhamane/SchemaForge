/**
 * Data grid (feature 010; FR-010 – FR-016, FR-050; contracts/data-grid.md). One dialog per table:
 * the ARIA grid pattern (one tab stop, arrow keys, labelled cells), type-aware cell editors, NULL
 * and default, paste from a spreadsheet, and the live data checks per cell. Every change is a data
 * command, so undo/redo, dirty tracking, Save and autosave include the rows.
 */
import {
  ChevronDown,
  Download,
  Eraser,
  FileUp,
  FlaskConical,
  MoreHorizontal,
  Plus,
  Redo2,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useStore } from "zustand";
import { commandRegistry } from "@/app/commands";
import { dataGridStore, type Cell } from "@/app/data/store";
import { downloadBlob } from "@/app/export/download";
import { appDocumentSource } from "@/app/projects/documentSource";
import { selectCanRedo, selectCanUndo, useEditor, useEditorStoreApi } from "@/app/store";
import { uiStore } from "@/app/ui";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  addRow,
  deleteRows,
  MAX_ROWS,
  pasteCells,
  pastePlan,
  rowsOf,
  setCell,
  type CellInput,
} from "@/domain/commands/dataCommands";
import { formatDataType } from "@/domain/dataTypes";
import { rowsToCsv } from "@/domain/data/csvExport";
import { parseTsv } from "@/domain/data/tsv";
import { schemaFileName, type SchemaSource } from "@/domain/export/fileName";
import type { Column, Table } from "@/domain/model";
import type { Issue } from "@/domain/validation/engine";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const toolButton = `inline-flex min-h-8 items-center gap-1.5 rounded-md border border-input bg-surface px-3 text-sm text-ink hover:bg-muted disabled:opacity-60 [&_svg]:size-4 [&_svg]:shrink-0 ${focusRing}`;
const primaryButton = `inline-flex min-h-8 items-center gap-1.5 rounded-md border border-primary bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60 [&_svg]:size-4 [&_svg]:shrink-0 ${focusRing}`;
const menuItem = "gap-2 [&_svg]:size-4";
const NUMERIC = new Set([
  "smallint",
  "integer",
  "bigint",
  "numeric",
  "decimal",
  "real",
  "double precision",
]);

const cellId = (grid: string, row: number, column: number) => `${grid}-r${row}-c${column}`;
const n = (value: number) => value.toLocaleString("en-US");
const rowsText = (count: number) => `${n(count)} row${count === 1 ? "" : "s"}`;

/** The open schema, which names the CSV download (feature 017 FR-009). */
function schemaSource(): SchemaSource {
  const source = appDocumentSource.getState().source;
  return source.kind === "server"
    ? { kind: "server", projectName: source.name }
    : { kind: "local", fileName: uiStore.getState().fileName };
}

function ToolButton({
  icon,
  children,
  primary,
  ...props
}: { icon: ReactNode; primary?: boolean } & React.ComponentProps<"button">) {
  return (
    <button type="button" className={primary ? primaryButton : toolButton} {...props}>
      {icon}
      {children}
    </button>
  );
}

/** The header's "select all" checkbox: checked, mixed (some rows) or unchecked. */
function SelectAllBox({
  checked,
  mixed,
  disabled,
  onChange,
}: {
  checked: boolean;
  mixed: boolean;
  disabled: boolean;
  onChange(): void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <input
      ref={ref}
      type="checkbox"
      tabIndex={-1}
      aria-label="Select all rows"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      className={`size-4 accent-primary ${focusRing}`}
    />
  );
}

function CellEditor({
  column,
  draft,
  label,
  onDraft,
  onCommit,
  onCancel,
}: {
  column: Column;
  draft: string;
  label: string;
  onDraft(value: string): void;
  onCommit(move: "down" | "right" | "left" | "none"): void;
  onCancel(): void;
}) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement & HTMLSelectElement>(null);
  useEffect(() => {
    const element = ref.current as HTMLElement | null;
    element?.focus();
    // Typing replaces the value; Enter/F2 keeps it with the caret at the end.
    if (element instanceof HTMLInputElement && element.type === "text") {
      element.setSelectionRange(element.value.length, element.value.length);
    }
  }, []);
  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    const multiline = column.dataType === "json" || column.dataType === "jsonb";
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    } else if (event.key === "Enter" && (!multiline || event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      onCommit("down");
    } else if (event.key === "Tab") {
      event.preventDefault();
      onCommit(event.shiftKey ? "left" : "right");
    }
  };
  const common = {
    "aria-label": label,
    value: draft,
    onKeyDown,
    onBlur: () => onCommit("none"),
    className: `w-full min-w-24 rounded border border-sf-input-border bg-surface px-1 py-0.5 text-sm text-ink ${focusRing}`,
  };
  if (column.dataType === "boolean") {
    return (
      <select ref={ref} {...common} onChange={(e) => onDraft(e.target.value)}>
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
    );
  }
  if (column.dataType === "json" || column.dataType === "jsonb") {
    return <textarea ref={ref} rows={3} {...common} onChange={(e) => onDraft(e.target.value)} />;
  }
  return (
    <input
      ref={ref}
      type={column.dataType === "date" ? "date" : "text"}
      inputMode={NUMERIC.has(column.dataType) ? "decimal" : undefined}
      {...common}
      onChange={(e) => onDraft(e.target.value)}
    />
  );
}

/**
 * Column widths by type (feature 015, FR-007): narrow for numbers, booleans and dates, wider for
 * text and JSON. Fixed widths with `max-w`, so a long value is truncated instead of widening the
 * column; the grid scrolls horizontally when the columns don't fit.
 */
function columnWidth(column: Column): string {
  if (column.dataType === "boolean") return "w-24 min-w-24 max-w-24";
  if (NUMERIC.has(column.dataType)) return "w-32 min-w-32 max-w-32";
  if (column.dataType.startsWith("date") || column.dataType.startsWith("time"))
    return "w-44 min-w-44 max-w-44";
  return "w-56 min-w-56 max-w-56";
}

function DataGrid({ table }: { table: Table }) {
  const editor = useEditorStoreApi();
  const model = useEditor((s) => s.model);
  const issues = useEditor((s) => s.issues);
  const grid = useId();
  const rows = rowsOf(model, table.id);
  const active = useStore(dataGridStore, (s) => s.active);
  const draft = useStore(dataGridStore, (s) => s.draft);
  const focusRequest = useStore(dataGridStore, (s) => s.focusRequest);
  const pending = useStore(dataGridStore, (s) => s.pendingTarget);
  const columns = table.columns;
  const tableRef = useRef<HTMLTableElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const canUndo = useEditor(selectCanUndo);
  const canRedo = useEditor(selectCanRedo);
  const selected = useStore(dataGridStore, (s) => s.selected);
  const rowIds = useMemo(() => rows.map((r) => r.id), [rows]);
  const selectedIds = useMemo(() => rowIds.filter((id) => selected.has(id)), [rowIds, selected]);
  const allSelected = rows.length > 0 && selectedIds.length === rows.length;

  // Rows that went away (delete, undo) leave the selection.
  useEffect(() => dataGridStore.getState().pruneSelection(rowIds), [rowIds]);

  const rowIssues = useMemo(
    () => issues.filter((i): i is Issue => i.targetKind === "row" && i.tableId === table.id),
    [issues, table.id],
  );
  const rowIndex = useMemo(() => new Map(rows.map((r, i) => [r.id, i])), [rows]);
  const byCell = useMemo(() => {
    const map = new Map<string, Issue[]>();
    for (const issue of rowIssues) {
      const key = `${issue.targetId} ${issue.columnId ?? ""}`;
      map.set(key, [...(map.get(key) ?? []), issue]);
    }
    return map;
  }, [rowIssues]);

  const dispatch = (command: Parameters<ReturnType<typeof editor.getState>["dispatch"]>[0]) => {
    const result = editor.getState().dispatch(command);
    if (!result.ok) dataGridStore.getState().say(result.reason);
    return result.ok;
  };
  const clamp = (cell: Cell): Cell => ({
    row: Math.max(0, Math.min(cell.row, rows.length - 1)),
    column: Math.max(0, Math.min(cell.column, columns.length - 1)),
  });

  // Resolve a requested row/column (a problem's "go to cell") once the rows are known.
  useEffect(() => {
    if (!pending) return;
    const row = pending.rowId ? (rowIndex.get(pending.rowId) ?? 0) : 0;
    const column = pending.columnId
      ? Math.max(
          0,
          columns.findIndex((c) => c.id === pending.columnId),
        )
      : 0;
    dataGridStore.getState().clearPending();
    dataGridStore.getState().setActive({ row, column });
  }, [pending, rowIndex, columns]);

  // Keep the active cell inside the grid, and move focus there when asked. Focus moves after two
  // frames: a menu that opened the grid returns focus to its trigger when it closes, first.
  useEffect(() => {
    if (rows.length === 0 || columns.length === 0) {
      const frame = requestAnimationFrame(() =>
        requestAnimationFrame(() => addRef.current?.focus()),
      );
      return () => cancelAnimationFrame(frame);
    }
    const cell = clamp(active);
    if (cell.row !== active.row || cell.column !== active.column) {
      dataGridStore.getState().setActive(cell);
      return;
    }
    if (dataGridStore.getState().draft !== null) return;
    // Never pull focus back from an edit that started in the meantime (typing right away).
    const target = () => {
      if (dataGridStore.getState().draft === null) {
        document.getElementById(cellId(grid, cell.row, cell.column))?.focus();
      }
    };
    target();
    const frame = requestAnimationFrame(() => requestAnimationFrame(target));
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest, rows.length, columns.length]);

  const activeRow = rows[active.row];
  const activeColumn = columns[active.column];
  const setActiveValue = (value: CellInput) => {
    if (activeRow && activeColumn)
      dispatch(setCell(table.id, activeRow.id, activeColumn.id, value));
  };
  const addRowAfter = () => {
    const at = rows.length === 0 ? 0 : active.row + 1;
    if (dispatch(addRow(table.id, at))) dataGridStore.getState().setActive({ row: at, column: 0 });
  };
  const deleteActiveRow = () => {
    if (!activeRow) return;
    if (dispatch(deleteRows(table.id, [activeRow.id]))) {
      dataGridStore.getState().say(`Row ${active.row + 1} deleted.`);
      dataGridStore.getState().setActive(clamp({ row: active.row, column: active.column }));
    }
  };
  const toggleAll = () => {
    const grid = dataGridStore.getState();
    if (allSelected) grid.clearSelection();
    else grid.selectAll(rowIds);
    grid.say(allSelected ? "Selection cleared." : `${rowsText(rows.length)} selected.`);
  };
  const onCheck = (event: ChangeEvent<HTMLInputElement>, rowId: string) => {
    const grid = dataGridStore.getState();
    // Shift+click selects the range from the last clicked row; click and Ctrl+click toggle one.
    if ((event.nativeEvent as MouseEvent).shiftKey) grid.selectRange(rowId, rowIds);
    else grid.toggleRow(rowId);
  };
  const deleteSelected = () => {
    const ids = selectedIds;
    if (ids.length === 0) return;
    const what = rowsText(ids.length);
    uiStore.getState().openConfirm({
      title: `Delete ${what}?`,
      description: `The ${ids.length === 1 ? "selected row" : `${n(ids.length)} selected rows`} will be removed from ${table.name || "(unnamed)"}. You can undo this.`,
      items: [],
      confirmLabel: `Delete ${what}`,
      onConfirm: () => {
        if (!dispatch(deleteRows(table.id, ids))) return;
        dataGridStore.getState().clearSelection();
        dataGridStore.getState().say(`${what} deleted.`);
      },
      // Back to the grid: the active cell (kept inside the grid), or Add row when it is empty.
      focusAfter: () => dataGridStore.getState().setActive(dataGridStore.getState().active),
    });
  };
  const history = (command: "model.undo" | "model.redo") => {
    commandRegistry.run(command);
    dataGridStore.getState().setActive(dataGridStore.getState().active, false);
  };
  const exportCsv = () => {
    const csv = rowsToCsv(columns, rows);
    const name = schemaFileName(schemaSource(), "csv");
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), name);
    dataGridStore.getState().say(`Exported ${rowsText(rows.length)} as ${name}.`);
  };
  const startEdit = (initial?: string) => {
    if (!activeRow || !activeColumn) return;
    const current = activeRow.values[activeColumn.id];
    const start =
      initial ??
      (typeof current === "string" ? current : activeColumn.dataType === "boolean" ? "true" : "");
    dataGridStore.getState().setDraft(start);
  };
  const commit = (move: "down" | "right" | "left" | "none") => {
    const text = dataGridStore.getState().draft;
    if (text === null) return;
    dataGridStore.getState().setDraft(null);
    if (activeRow && activeColumn && activeRow.values[activeColumn.id] !== text)
      setActiveValue(text);
    const next =
      move === "down"
        ? { row: Math.min(active.row + 1, rows.length - 1), column: active.column }
        : move === "right"
          ? { row: active.row, column: Math.min(active.column + 1, columns.length - 1) }
          : move === "left"
            ? { row: active.row, column: Math.max(active.column - 1, 0) }
            : active;
    dataGridStore.getState().setActive(next, move !== "none");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (draft !== null || rows.length === 0) return;
    const mod = event.ctrlKey || event.metaKey;
    // Keys the grid handles never reach the editor's global shortcuts (Delete deletes a column
    // there); everything else (Ctrl+Z, Ctrl+S, …) still does.
    const handled = [
      "ArrowDown",
      "ArrowUp",
      "ArrowRight",
      "ArrowLeft",
      "Home",
      "End",
      "PageDown",
      "PageUp",
      "Enter",
      "F2",
      "Delete",
    ];
    if (handled.includes(event.key) || (event.key.length === 1 && !mod && !event.altKey)) {
      event.stopPropagation();
    }
    // Feature 017: Space toggles the active row, Ctrl+A selects all, Delete deletes the selection.
    if (event.key === " " && !mod && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      if (activeRow) dataGridStore.getState().toggleRow(activeRow.id);
      return;
    }
    if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      event.stopPropagation();
      dataGridStore.getState().selectAll(rowIds);
      dataGridStore.getState().say(`${rowsText(rows.length)} selected.`);
      return;
    }
    if (event.key === "Delete" && !mod && selectedIds.length > 0) {
      event.preventDefault();
      deleteSelected();
      return;
    }
    const move = (cell: Cell) => {
      event.preventDefault();
      dataGridStore.getState().setActive(clamp(cell));
    };
    switch (event.key) {
      case "ArrowDown":
        return move({ ...active, row: active.row + 1 });
      case "ArrowUp":
        return move({ ...active, row: active.row - 1 });
      case "ArrowRight":
        return move({ ...active, column: active.column + 1 });
      case "ArrowLeft":
        return move({ ...active, column: active.column - 1 });
      case "Home":
        return move(mod ? { row: 0, column: 0 } : { ...active, column: 0 });
      case "End":
        return move(
          mod
            ? { row: rows.length - 1, column: columns.length - 1 }
            : { ...active, column: columns.length - 1 },
        );
      case "PageDown":
        return move({ ...active, row: active.row + 10 });
      case "PageUp":
        return move({ ...active, row: active.row - 10 });
      case "Enter":
        event.preventDefault();
        if (mod) addRowAfter();
        else startEdit();
        return;
      case "F2":
        event.preventDefault();
        return startEdit();
      case "Delete":
        event.preventDefault();
        if (mod) deleteActiveRow();
        else setActiveValue(null);
        return;
      default:
        if (event.key.length === 1 && !mod && !event.altKey) {
          event.preventDefault();
          startEdit(activeColumn?.dataType === "boolean" ? undefined : event.key);
        }
    }
  };

  const onPaste = (event: React.ClipboardEvent) => {
    if (draft !== null) return;
    const text = event.clipboardData.getData("text/plain");
    if (!text) return;
    event.preventDefault();
    const block = parseTsv(text);
    const start = rows.length === 0 ? { row: 0, column: 0 } : active;
    const plan = pastePlan(editor.getState().model, table.id, start.row, start.column, block);
    if (typeof plan === "string") {
      dataGridStore.getState().say(plan);
      return;
    }
    if (!dispatch(pasteCells(table.id, start.row, start.column, block))) return;
    const parts = [`Pasted ${block.length} row${block.length === 1 ? "" : "s"}`];
    if (plan.addedRows) parts.push(`added ${plan.addedRows}`);
    if (plan.droppedColumns)
      parts.push(
        `left out ${plan.droppedColumns} column${plan.droppedColumns === 1 ? "" : "s"} that didn't fit`,
      );
    dataGridStore.getState().say(`${parts.join(", ")}.`);
    dataGridStore.getState().setActive(start);
  };

  const issueText = (issue: Issue) => {
    const column = columns.find((c) => c.id === issue.columnId);
    const where = `Row ${(rowIndex.get(issue.targetId) ?? 0) + 1}${column ? `, ${column.name}` : ""}`;
    return `${where}: ${issue.message}`;
  };
  const sandboxEnabled = commandRegistry.get("data.checkInSandbox")?.isEnabled?.() !== false;

  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-3">
      <div
        role="toolbar"
        aria-label="Rows"
        className="flex flex-wrap items-center gap-2 border-b border-border pb-3"
      >
        <ToolButton
          ref={addRef}
          icon={<Plus aria-hidden="true" />}
          onClick={addRowAfter}
          disabled={rows.length >= MAX_ROWS}
        >
          Add row
        </ToolButton>
        <ToolButton
          icon={<Trash2 aria-hidden="true" />}
          onClick={deleteSelected}
          disabled={selectedIds.length === 0}
        >
          Delete selected
        </ToolButton>
        <ToolButton
          icon={<Undo2 aria-hidden="true" />}
          onClick={() => history("model.undo")}
          disabled={!canUndo}
          aria-keyshortcuts="Control+Z"
          title="Undo (Ctrl+Z)"
        >
          Undo
        </ToolButton>
        <ToolButton
          icon={<Redo2 aria-hidden="true" />}
          onClick={() => history("model.redo")}
          disabled={!canRedo}
          aria-keyshortcuts="Control+Shift+Z"
          title="Redo (Ctrl+Shift+Z)"
        >
          Redo
        </ToolButton>
        <DropdownMenu>
          <DropdownMenuTrigger className={toolButton}>
            <MoreHorizontal aria-hidden="true" />
            More
            <ChevronDown aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-auto min-w-52">
            <DropdownMenuItem
              className={menuItem}
              disabled={!activeRow || !activeColumn}
              onSelect={() => setActiveValue(null)}
            >
              <Eraser aria-hidden="true" />
              Set NULL
            </DropdownMenuItem>
            <DropdownMenuItem
              className={menuItem}
              disabled={!activeRow || !activeColumn}
              onSelect={() => setActiveValue(undefined)}
            >
              <RotateCcw aria-hidden="true" />
              Use default
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className={menuItem}
              onSelect={() => dataGridStore.getState().openCsv(table.id)}
            >
              <FileUp aria-hidden="true" />
              Import CSV…
            </DropdownMenuItem>
            <DropdownMenuItem
              className={menuItem}
              onSelect={() => dataGridStore.getState().openGenerate(table.id)}
            >
              <Sparkles aria-hidden="true" />
              Generate sample rows…
            </DropdownMenuItem>
            <DropdownMenuItem
              className={menuItem}
              disabled={columns.length === 0}
              onSelect={exportCsv}
            >
              <Download aria-hidden="true" />
              Export CSV
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ToolButton
          primary
          icon={<FlaskConical aria-hidden="true" />}
          className={`${primaryButton} ml-auto`}
          disabled={!sandboxEnabled}
          onClick={() => commandRegistry.run("data.checkInSandbox")}
        >
          Check data in sandbox
        </ToolButton>
      </div>
      <div className="flex min-h-8 flex-wrap items-center gap-3 text-sm">
        {selectedIds.length > 0 ? (
          <div
            role="group"
            aria-label="Selection"
            className="flex items-center gap-2 rounded-md bg-accent px-2 py-1 text-accent-foreground"
            data-testid="data-selection-bar"
          >
            <span className="font-medium">{n(selectedIds.length)} selected</span>
            <ToolButton icon={<Trash2 aria-hidden="true" />} onClick={deleteSelected}>
              Delete selected
            </ToolButton>
            <ToolButton
              icon={<X aria-hidden="true" />}
              onClick={() => {
                dataGridStore.getState().clearSelection();
                dataGridStore.getState().say("Selection cleared.");
              }}
            >
              Clear
            </ToolButton>
          </div>
        ) : null}
        <span className="ml-auto text-muted-foreground" data-testid="data-row-count">
          {n(rows.length)} of {n(MAX_ROWS)} rows ·{" "}
          {rowIssues.length === 0
            ? "no problems"
            : `${rowIssues.length} problem${rowIssues.length === 1 ? "" : "s"}`}
        </span>
      </div>
      {columns.length === 0 ? (
        <p className="text-sm text-ink">This table has no columns yet. Add a column first.</p>
      ) : (
        <div className="max-h-[55vh] overflow-auto rounded-md border border-border">
          <table
            ref={tableRef}
            role="grid"
            aria-label={`Rows of ${table.name || "(unnamed)"}`}
            aria-rowcount={rows.length + 1}
            aria-colcount={columns.length + 2}
            aria-multiselectable="true"
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            className="w-max min-w-full border-collapse text-sm"
          >
            <thead className="sticky top-0 z-20 bg-muted shadow-[inset_0_-1px_0_var(--color-border)]">
              <tr role="row" aria-rowindex={1}>
                <th
                  role="columnheader"
                  aria-colindex={1}
                  scope="col"
                  className="sticky left-0 z-10 w-10 min-w-10 bg-muted px-3 py-1 text-left"
                >
                  <SelectAllBox
                    checked={allSelected}
                    mixed={selectedIds.length > 0 && !allSelected}
                    disabled={rows.length === 0}
                    onChange={toggleAll}
                  />
                </th>
                <th
                  role="columnheader"
                  aria-colindex={2}
                  scope="col"
                  className="sticky left-10 z-10 w-12 bg-muted px-2 py-1 text-left font-semibold text-muted-foreground"
                >
                  #
                </th>
                {columns.map((column, c) => (
                  <th
                    key={column.id}
                    role="columnheader"
                    aria-colindex={c + 3}
                    scope="col"
                    className={`${columnWidth(column)} px-2 py-1 text-left font-semibold whitespace-nowrap text-ink`}
                  >
                    <span className="flex min-w-0 items-baseline gap-1">
                      <span className="min-w-0 truncate" title={column.name || "(unnamed)"}>
                        {column.name || "(unnamed)"}
                      </span>{" "}
                      <span
                        className="min-w-0 shrink truncate font-mono text-xs font-normal text-muted-foreground"
                        title={formatDataType(column)}
                      >
                        {formatDataType(column)}
                      </span>
                      {table.primaryKey?.columnIds.includes(column.id) ? (
                        <span className="shrink-0 text-xs">PK</span>
                      ) : null}
                      {!column.nullable ? <span className="shrink-0 text-xs">NN</span> : null}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr
                  key={row.id}
                  role="row"
                  aria-rowindex={r + 2}
                  aria-selected={selected.has(row.id)}
                  className="bg-surface even:bg-sf-surface-muted aria-selected:bg-accent"
                >
                  <td
                    role="gridcell"
                    aria-colindex={1}
                    className="sticky left-0 z-10 w-10 min-w-10 border-t border-border bg-inherit px-3 py-1 align-top"
                  >
                    <input
                      type="checkbox"
                      tabIndex={-1}
                      aria-label={`Select row ${r + 1}`}
                      checked={selected.has(row.id)}
                      onChange={(event) => onCheck(event, row.id)}
                      className={`size-4 accent-primary ${focusRing}`}
                    />
                  </td>
                  <th
                    role="rowheader"
                    aria-colindex={2}
                    scope="row"
                    className="sticky left-10 z-10 border-t border-border bg-inherit px-2 py-1 text-right font-normal whitespace-nowrap text-muted-foreground"
                  >
                    {r + 1}
                    {(byCell.get(`${row.id} `) ?? []).length > 0 ? (
                      <span
                        className="ml-1 font-semibold text-error"
                        title={(byCell.get(`${row.id} `) ?? []).map((i) => i.message).join(" ")}
                      >
                        !
                      </span>
                    ) : null}
                  </th>
                  {columns.map((column, c) => {
                    const isActive = r === active.row && c === active.column;
                    const value = row.values[column.id];
                    const problems = [
                      ...(byCell.get(`${row.id} ${column.id}`) ?? []),
                      ...(byCell.get(`${row.id} `) ?? []),
                    ];
                    const describedBy = problems.length > 0 ? `${cellId(grid, r, c)}-p` : undefined;
                    const label = `${column.name}, row ${r + 1}`;
                    return (
                      <td
                        key={column.id}
                        id={cellId(grid, r, c)}
                        role="gridcell"
                        aria-colindex={c + 3}
                        tabIndex={isActive && draft === null ? 0 : -1}
                        aria-invalid={problems.length > 0 || undefined}
                        aria-describedby={describedBy}
                        data-cell-row-id={row.id}
                        data-cell-column-id={column.id}
                        onClick={() => dataGridStore.getState().setActive({ row: r, column: c })}
                        onDoubleClick={() => startEdit()}
                        className={[
                          `${columnWidth(column)} border-t border-border px-2 py-1 align-top whitespace-nowrap`,
                          isActive ? "outline-2 -outline-offset-2 outline-focus-ring" : "",
                          problems.length > 0
                            ? "bg-error/5 shadow-[inset_0_0_0_1px_var(--color-error)]"
                            : "",
                          focusRing,
                        ].join(" ")}
                      >
                        {isActive && draft !== null ? (
                          <CellEditor
                            column={column}
                            draft={draft}
                            label={label}
                            onDraft={(text) => dataGridStore.getState().setDraft(text)}
                            onCommit={commit}
                            onCancel={() => dataGridStore.getState().setActive(active)}
                          />
                        ) : value === undefined ? (
                          <span className="text-muted-foreground">default</span>
                        ) : value === null ? (
                          <span className="italic text-muted-foreground">NULL</span>
                        ) : (
                          <span
                            // The full value on hover; long values are cut with an ellipsis.
                            title={String(value)}
                            className={`block truncate ${
                              column.dataType === "json" ||
                              column.dataType === "jsonb" ||
                              NUMERIC.has(column.dataType)
                                ? "font-mono"
                                : ""
                            }`}
                          >
                            {value}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {/* Each problem cell's description, outside the grid so a cell reads only its value. */}
      <div className="sr-only">
        {rows.flatMap((row, r) =>
          columns.flatMap((column, c) => {
            const problems = [
              ...(byCell.get(`${row.id} ${column.id}`) ?? []),
              ...(byCell.get(`${row.id} `) ?? []),
            ];
            return problems.length === 0
              ? []
              : [
                  <span key={`${row.id}-${column.id}`} id={`${cellId(grid, r, c)}-p`}>
                    {problems.map((p) => p.message).join(" ")}
                  </span>,
                ];
          }),
        )}
      </div>
      {rows.length === 0 && columns.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          No rows yet. Add a row, or paste cells from a spreadsheet after adding one.
        </p>
      ) : null}
      {rowIssues.length > 0 ? (
        <section aria-labelledby={`${grid}-problems`} className="text-sm">
          <h3 id={`${grid}-problems`} className="font-semibold text-ink">
            Problems
          </h3>
          <ul className="max-h-32 overflow-y-auto">
            {rowIssues.map((issue, i) => (
              <li key={`${issue.code}-${issue.targetId}-${issue.columnId ?? ""}-${i}`}>
                <button
                  type="button"
                  className={`min-h-6 rounded px-1 text-left text-error hover:underline ${focusRing}`}
                  onClick={() => {
                    const row = rowIndex.get(issue.targetId) ?? 0;
                    const column = Math.max(
                      0,
                      columns.findIndex((c) => c.id === issue.columnId),
                    );
                    dataGridStore.getState().setActive({ row, column });
                  }}
                >
                  {issueText(issue)}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function DataGridAnnouncer() {
  const message = useStore(dataGridStore, (s) => s.message);
  const id = useStore(dataGridStore, (s) => s.messageId);
  return (
    <p role="status" aria-live="polite" className="sr-only" data-testid="data-announcement">
      <span key={id}>{message}</span>
    </p>
  );
}

export function DataGridDialog() {
  const tableId = useStore(dataGridStore, (s) => s.tableId);
  const table = useEditor((s) => s.model.schema.tables.find((t) => t.id === tableId));
  const open = tableId !== null && table !== undefined;
  return (
    <>
      <DataGridAnnouncer />
      <Dialog
        open={open}
        onOpenChange={(next) => (next ? undefined : dataGridStore.getState().close())}
      >
        <DialogContent
          className="max-h-[90vh] sm:max-w-5xl"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            // Escape while editing cancels the edit, not the dialog.
            if (dataGridStore.getState().draft !== null) event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            const target = dataGridStore.getState().returnFocus;
            if (target?.isConnected) {
              event.preventDefault();
              target.focus();
            }
          }}
        >
          <DialogTitle className="text-base font-semibold text-ink">
            Data of {table?.name || "(unnamed)"}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Rows saved with the model. Arrow keys move, Enter edits, Delete sets NULL, Ctrl+Enter
            adds a row, Ctrl+V pastes from a spreadsheet. Space selects a row, Ctrl+A selects all,
            Delete removes the selected rows, Ctrl+Z undoes.
          </DialogDescription>
          {table ? <DataGrid table={table} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
