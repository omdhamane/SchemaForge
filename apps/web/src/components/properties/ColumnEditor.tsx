/**
 * One column in the Properties panel (T051, FR-020–FR-024). Length is shown only for char/varchar
 * and precision/scale only for numeric/decimal (FR-022). Nullable is locked for primary-key and
 * identity columns; identity is offered only for integer types (FR-023, FR-031).
 */
import { ArrowDown, ArrowUp, MoreHorizontal, Trash2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useId, useRef } from "react";
import { flushSync } from "react-dom";
import { addColumnAfter, discardPendingColumn, discardPendingColumnSoon } from "@/app/columnEntry";
import { useEditor, useEditorStoreApi } from "@/app/store";
import { domIds, focusNow, uiStore } from "@/app/ui";
import { useModelActions } from "@/app/useModelActions";
import { highlightClass, useIssueHighlightLookup } from "@/app/useIssueHighlight";
import { IssueBadge } from "@/components/validation/IssueBadge";
import {
  renameColumn,
  setIdentity,
  updateColumn,
  type ColumnPatch,
} from "@/domain/commands/columnCommands";
import { acceptsLength, acceptsPrecisionScale, isIntegerType } from "@/domain/dataTypes";
import type { Column, Table } from "@/domain/model";
import { TypeCombobox } from "./TypeCombobox";
import {
  CheckboxField,
  Field,
  IconButton,
  OptionalIntegerField,
  OptionalTextField,
  TextField,
} from "./fields";

export function ColumnEditor({
  table,
  column,
  index,
}: {
  table: Table;
  column: Column;
  index: number;
}) {
  const dispatch = useEditor((s) => s.dispatch);
  const tableCount = useEditor((s) => s.model.schema.tables.length);
  const editor = useEditorStoreApi();
  const revisionBefore = useRef<number | null>(null);
  const group = useRef<HTMLDivElement>(null);
  const actions = useModelActions();
  const typeId = useId();
  const name = column.name || "(unnamed)";
  const inPk = table.primaryKey?.columnIds.includes(column.id) ?? false;
  const severity = useIssueHighlightLookup()(column.id);

  const update = (patch: ColumnPatch): string | null => {
    const result = dispatch(updateColumn(column.id, patch));
    return result.ok ? null : result.reason;
  };

  const nullableLock = inPk
    ? "Primary key columns are always NOT NULL."
    : column.identity
      ? "Identity columns are always NOT NULL."
      : undefined;

  return (
    <div
      ref={group}
      role="group"
      aria-label={`Column ${name}`}
      data-column-id={column.id}
      data-issue-target={column.id}
      data-issue-highlight={severity ?? undefined}
      tabIndex={-1}
      className={`flex flex-col gap-2 rounded-md border border-border p-3 ${highlightClass(severity)}`}
    >
      <IssueBadge severity={severity} />
      <div className="flex items-end gap-1">
        <div className="min-w-0 flex-1">
          <TextField
            id={domIds.columnName(column.id)}
            label="Name"
            value={column.name}
            onCommit={(next) => {
              revisionBefore.current = editor.getState().revision;
              const result = dispatch(renameColumn(column.id, next));
              return result.ok ? null : result.reason;
            }}
            // Feature 006 (FR-018): Enter adds the next column, focused; Escape or leaving a new,
            // untouched column removes it again.
            onEnter={() => {
              const before = revisionBefore.current ?? editor.getState().revision;
              revisionBefore.current = null;
              // Render the new column and focus it within this key press, so the next key or
              // action can't land before focus has moved.
              const added = flushSync(() => addColumnAfter(editor, column.id, before));
              if (added) focusNow(domIds.columnName(added));
            }}
            onEscape={() => {
              const previous = flushSync(() => discardPendingColumn(editor, column.id));
              if (previous) focusNow(domIds.columnName(previous));
            }}
            onLeave={(event) => {
              revisionBefore.current = null;
              // Moving within this column (its buttons, its type) keeps it.
              const next = event.relatedTarget;
              if (next instanceof Node && group.current?.contains(next)) return;
              discardPendingColumnSoon(editor, column.id);
            }}
          />
        </div>
        <IconButton
          label={`Move ${name} up`}
          disabled={index === 0}
          onClick={() => actions.moveColumn(column.id, -1)}
        >
          <ArrowUp aria-hidden="true" className="size-4" />
        </IconButton>
        <IconButton
          label={`Move ${name} down`}
          disabled={index === table.columns.length - 1}
          onClick={() => actions.moveColumn(column.id, 1)}
        >
          <ArrowDown aria-hidden="true" className="size-4" />
        </IconButton>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            aria-label={`More actions for column ${name}`}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-ink hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuItem
              disabled={tableCount < 2}
              onSelect={() =>
                uiStore
                  .getState()
                  .openRelationship({ childTableId: table.id, childColumnId: column.id })
              }
            >
              Add relationship…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <IconButton
          label={`Delete column ${name}`}
          tone="danger"
          onClick={() => actions.requestDeleteColumn(column.id)}
        >
          <Trash2 aria-hidden="true" className="size-4" />
        </IconButton>
      </div>

      <Field label="Type" htmlFor={typeId}>
        <TypeCombobox
          id={typeId}
          value={column.dataType}
          onChange={(dataType) => update({ dataType })}
        />
      </Field>

      {acceptsLength(column.dataType) ? (
        <OptionalIntegerField
          label="Length"
          min={1}
          value={column.length}
          onCommit={(length) => update({ length })}
        />
      ) : null}
      {acceptsPrecisionScale(column.dataType) ? (
        <div className="grid grid-cols-2 gap-2">
          <OptionalIntegerField
            label="Precision"
            min={1}
            max={1000}
            value={column.precision}
            onCommit={(precision) => update({ precision })}
          />
          <OptionalIntegerField
            label="Scale"
            min={0}
            max={1000}
            value={column.scale}
            onCommit={(scale) => update({ scale })}
          />
        </div>
      ) : null}

      <OptionalTextField
        label="Default"
        value={column.default}
        disabled={column.identity}
        description={column.identity ? "Identity columns cannot have a default." : undefined}
        placeholder={column.identity ? undefined : "e.g. 0, 'text', now()"}
        onCommit={(value) => update({ default: value })}
      />

      <div className="flex flex-col gap-1.5">
        <CheckboxField
          label="Nullable"
          checked={column.nullable}
          disabled={nullableLock !== undefined}
          description={nullableLock}
          onChange={(nullable) => update({ nullable })}
        />
        <CheckboxField
          label="Identity"
          checked={column.identity}
          disabled={!isIntegerType(column.dataType)}
          description={
            isIntegerType(column.dataType) ? undefined : "Only smallint, integer, and bigint."
          }
          onChange={(on) => dispatch(setIdentity(column.id, on))}
        />
      </div>
    </div>
  );
}
