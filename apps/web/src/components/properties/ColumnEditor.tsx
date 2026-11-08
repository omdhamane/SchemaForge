/**
 * One column in the Properties panel (T051, FR-020–FR-024). Length is shown only for char/varchar
 * and precision/scale only for numeric/decimal (FR-022). Nullable is locked for primary-key and
 * identity columns; identity is offered only for integer types (FR-023, FR-031).
 */
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { useId } from "react";
import { useEditor } from "@/app/store";
import { domIds } from "@/app/ui";
import { useModelActions } from "@/app/useModelActions";
import { highlightClass, useIssueHighlightLookup } from "@/app/useIssueHighlight";
import { IssueBadge } from "@/components/validation/IssueBadge";
import {
  renameColumn,
  setIdentity,
  updateColumn,
  type ColumnPatch,
} from "@/domain/commands/columnCommands";
import {
  DATA_TYPES,
  acceptsLength,
  acceptsPrecisionScale,
  isIntegerType,
  type DataType,
} from "@/domain/dataTypes";
import type { Column, Table } from "@/domain/model";
import {
  CheckboxField,
  Field,
  IconButton,
  OptionalIntegerField,
  OptionalTextField,
  TextField,
  selectClass,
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
              const result = dispatch(renameColumn(column.id, next));
              return result.ok ? null : result.reason;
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
        <IconButton
          label={`Delete column ${name}`}
          tone="danger"
          onClick={() => actions.requestDeleteColumn(column.id)}
        >
          <Trash2 aria-hidden="true" className="size-4" />
        </IconButton>
      </div>

      <Field label="Type" htmlFor={typeId}>
        <select
          id={typeId}
          className={selectClass}
          value={column.dataType}
          onChange={(e) => update({ dataType: e.target.value as DataType })}
        >
          {DATA_TYPES.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </select>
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
