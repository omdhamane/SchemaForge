/**
 * Primary key and unique constraints (T052, FR-030–FR-033). Unnamed elements show their derived
 * name (contracts/naming.md) as the name field's placeholder and in their group label.
 */
import { Trash2 } from "lucide-react";
import { useMemo } from "react";
import { useEditor } from "@/app/store";
import {
  addUniqueConstraint,
  deleteUniqueConstraint,
  renamePrimaryKey,
  setPrimaryKey,
  updateUniqueConstraint,
} from "@/domain/commands/keyCommands";
import type { Table } from "@/domain/model";
import { deriveNames, displayName } from "@/domain/naming";
import { ColumnListPicker } from "./ColumnListPicker";
import { IconButton, OptionalTextField, SectionHeading, selectClass } from "./fields";

export function KeysSection({ table }: { table: Table }) {
  const model = useEditor((s) => s.model);
  const dispatch = useEditor((s) => s.dispatch);
  const names = useMemo(() => deriveNames(model), [model]);
  const pk = table.primaryKey;
  const reason = (result: { ok: boolean; reason?: string }) =>
    result.ok ? null : (result.reason ?? null);

  return (
    <>
      <section aria-labelledby="pk-heading" className="flex flex-col gap-2">
        <SectionHeading id="pk-heading">Primary key</SectionHeading>
        <ColumnListPicker
          id="pk-add-column"
          columns={table.columns}
          selected={pk?.columnIds ?? []}
          listLabel="Primary key columns"
          addLabel="Add column to primary key"
          ownerLabel="primary key"
          emptyText="No primary key."
          onChange={(columnIds) => dispatch(setPrimaryKey(table.id, columnIds))}
        />
        {pk ? (
          <OptionalTextField
            label="Primary key name"
            value={pk.name}
            placeholder={names.get(pk.id)}
            onCommit={(name) => reason(dispatch(renamePrimaryKey(table.id, name)))}
          />
        ) : null}
      </section>

      <section aria-labelledby="uq-heading" className="flex flex-col gap-2">
        <SectionHeading id="uq-heading">Unique constraints</SectionHeading>
        {table.uniqueConstraints.map((uq) => {
          const label = displayName(names, uq);
          return (
            <div
              key={uq.id}
              role="group"
              aria-label={`Unique constraint ${label}`}
              data-unique-id={uq.id}
              className="flex flex-col gap-2 rounded-md border border-border p-3"
            >
              <ColumnListPicker
                columns={table.columns}
                selected={uq.columnIds}
                listLabel="Unique constraint columns"
                addLabel="Add column to unique constraint"
                ownerLabel={`unique constraint ${label}`}
                minOne
                onChange={(columnIds) => dispatch(updateUniqueConstraint(uq.id, { columnIds }))}
              />
              <div className="flex items-end gap-1">
                <div className="min-w-0 flex-1">
                  <OptionalTextField
                    id={`unique-name-${uq.id}`}
                    label="Constraint name"
                    value={uq.name}
                    placeholder={names.get(uq.id)}
                    onCommit={(name) => reason(dispatch(updateUniqueConstraint(uq.id, { name })))}
                  />
                </div>
                <IconButton
                  label={`Delete unique constraint ${label}`}
                  tone="danger"
                  onClick={() => dispatch(deleteUniqueConstraint(uq.id))}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </IconButton>
              </div>
            </div>
          );
        })}
        {table.columns.length > 0 ? (
          <select
            id="unique-add"
            aria-label="Add unique constraint on"
            className={selectClass}
            value=""
            onChange={(e) => {
              if (e.target.value) dispatch(addUniqueConstraint(table.id, [e.target.value]));
            }}
          >
            <option value="" disabled>
              Add unique constraint on…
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
    </>
  );
}
