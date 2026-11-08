/** Indexes (T052, FR-034–FR-036): ordered columns, unique flag, optional name; B-tree only. */
import { Trash2 } from "lucide-react";
import { useMemo } from "react";
import { useEditor } from "@/app/store";
import { addIndex, deleteIndex, updateIndex } from "@/domain/commands/keyCommands";
import type { Table } from "@/domain/model";
import { deriveNames, displayName } from "@/domain/naming";
import { ColumnListPicker } from "./ColumnListPicker";
import { highlightClass, useIssueHighlightLookup } from "@/app/useIssueHighlight";
import { IssueBadge } from "@/components/validation/IssueBadge";
import {
  CheckboxField,
  IconButton,
  OptionalTextField,
  SectionHeading,
  selectClass,
} from "./fields";

export function IndexesSection({ table }: { table: Table }) {
  const model = useEditor((s) => s.model);
  const dispatch = useEditor((s) => s.dispatch);
  const names = useMemo(() => deriveNames(model), [model]);
  const severityFor = useIssueHighlightLookup();

  return (
    <section aria-labelledby="idx-heading" className="flex flex-col gap-2">
      <SectionHeading id="idx-heading">Indexes</SectionHeading>
      {table.indexes.map((index) => {
        const label = displayName(names, index);
        return (
          <div
            key={index.id}
            role="group"
            aria-label={`Index ${label}`}
            data-index-id={index.id}
            data-issue-target={index.id}
            data-issue-highlight={severityFor(index.id) ?? undefined}
            tabIndex={-1}
            className={`flex flex-col gap-2 rounded-md border border-border p-3 ${highlightClass(severityFor(index.id))}`}
          >
            <IssueBadge severity={severityFor(index.id)} />
            <ColumnListPicker
              columns={table.columns}
              selected={index.columnIds}
              listLabel="Index columns"
              addLabel="Add column to index"
              ownerLabel={`index ${label}`}
              minOne
              onChange={(columnIds) => dispatch(updateIndex(index.id, { columnIds }))}
            />
            <CheckboxField
              label="Unique"
              checked={index.unique}
              onChange={(unique) => dispatch(updateIndex(index.id, { unique }))}
            />
            <div className="flex items-end gap-1">
              <div className="min-w-0 flex-1">
                <OptionalTextField
                  id={`index-name-${index.id}`}
                  label="Index name"
                  value={index.name}
                  placeholder={names.get(index.id)}
                  onCommit={(name) => {
                    const result = dispatch(updateIndex(index.id, { name }));
                    return result.ok ? null : result.reason;
                  }}
                />
              </div>
              <IconButton
                label={`Delete index ${label}`}
                tone="danger"
                onClick={() => dispatch(deleteIndex(index.id))}
              >
                <Trash2 aria-hidden="true" className="size-4" />
              </IconButton>
            </div>
          </div>
        );
      })}
      {table.columns.length > 0 ? (
        <select
          id="index-add"
          aria-label="Add index on"
          className={selectClass}
          value=""
          onChange={(e) => {
            if (e.target.value) dispatch(addIndex(table.id, [e.target.value]));
          }}
        >
          <option value="" disabled>
            Add index on…
          </option>
          {table.columns.map((column) => (
            <option key={column.id} value={column.id}>
              {column.name || "(unnamed)"}
            </option>
          ))}
        </select>
      ) : (
        <p className="text-xs text-muted-foreground">Add columns first.</p>
      )}
    </section>
  );
}
