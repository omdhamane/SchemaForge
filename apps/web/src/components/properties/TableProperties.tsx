/**
 * Properties of the selected table (T051, FR-010–FR-013, FR-020–FR-024, FR-061): name with inline
 * duplicate-name error, X/Y position, columns, keys, indexes, and delete.
 */
import { dataGridStore } from "@/app/data/store";
import { Plus, Trash2 } from "lucide-react";
import { useEditor } from "@/app/store";
import { domIds } from "@/app/ui";
import { useModelActions } from "@/app/useModelActions";
import { highlightClass, useIssueHighlightLookup } from "@/app/useIssueHighlight";
import { IssueBadge } from "@/components/validation/IssueBadge";
import { moveTable } from "@/domain/commands/layoutCommands";
import type { Table } from "@/domain/model";
import { CollapsibleSection } from "./CollapsibleSection";
import { ColumnEditor } from "./ColumnEditor";
import { IndexesSection } from "./IndexesSection";
import { KeysSection } from "./KeysSection";
import { RelationshipsSection } from "./RelationshipsSection";
import { IntegerField, SectionHeading, TextField } from "./fields";

const buttonClass = [
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
].join(" ");

export function TableProperties({ table }: { table: Table }) {
  const actions = useModelActions();
  const tableSeverity = useIssueHighlightLookup()(table.id);
  const dispatch = useEditor((s) => s.dispatch);
  const position = useEditor((s) => s.model.layout.tables[table.id]) ?? { x: 0, y: 0 };
  // Feature 010: the table's rows (FR-010).
  const rowCount = useEditor((s) => s.model.data?.tables[table.id]?.rows.length ?? 0);

  return (
    <div className="flex flex-col gap-5">
      <section
        aria-labelledby="table-heading"
        data-issue-target={table.id}
        data-issue-highlight={tableSeverity ?? undefined}
        tabIndex={-1}
        className={`flex flex-col gap-2 rounded-md ${highlightClass(tableSeverity)}`}
      >
        <SectionHeading id="table-heading">Table</SectionHeading>
        <IssueBadge severity={tableSeverity} />
        <TextField
          id={domIds.tableName}
          label="Table name"
          value={table.name}
          onCommit={(name) => actions.renameTable(table.id, name)}
        />
        <div className="grid grid-cols-2 gap-2">
          <IntegerField
            label="X position"
            value={position.x}
            onCommit={(x) => {
              dispatch(moveTable(table.id, { x, y: position.y }));
              return null;
            }}
          />
          <IntegerField
            label="Y position"
            value={position.y}
            onCommit={(y) => {
              dispatch(moveTable(table.id, { x: position.x, y }));
              return null;
            }}
          />
        </div>
        <button
          type="button"
          onClick={() => dataGridStore.getState().open(table.id)}
          className={`${buttonClass} border-border text-ink hover:bg-muted`}
        >
          Edit data ({rowCount === 1 ? "1 row" : `${rowCount.toLocaleString("en-US")} rows`})
        </button>
        <button
          type="button"
          onClick={() => actions.requestDeleteTable(table.id)}
          className={`${buttonClass} border-border text-error hover:bg-muted`}
        >
          <Trash2 aria-hidden="true" className="size-4" />
          Delete table
        </button>
      </section>

      <CollapsibleSection
        id="columns"
        headingId="columns-heading"
        title="Columns"
        count={table.columns.length}
      >
        <section aria-labelledby="columns-heading" className="flex flex-col gap-2">
          {table.columns.length === 0 ? (
            <p className="text-xs text-muted-foreground">No columns yet.</p>
          ) : null}
          {table.columns.map((column, index) => (
            <ColumnEditor key={column.id} table={table} column={column} index={index} />
          ))}
          <button
            type="button"
            onClick={() => actions.addColumn(table.id)}
            className={`${buttonClass} border-input text-ink hover:bg-muted`}
          >
            <Plus aria-hidden="true" className="size-4" />
            Add column
          </button>
        </section>
      </CollapsibleSection>

      <CollapsibleSection id="keys" headingId="keys-heading" title="Keys">
        <KeysSection table={table} />
      </CollapsibleSection>
      <CollapsibleSection
        id="indexes"
        headingId="idx-heading"
        title="Indexes"
        count={table.indexes.length}
      >
        <IndexesSection table={table} />
      </CollapsibleSection>
      <CollapsibleSection id="relationships" headingId="rel-heading" title="Relationships">
        <RelationshipsSection table={table} />
      </CollapsibleSection>
    </div>
  );
}
