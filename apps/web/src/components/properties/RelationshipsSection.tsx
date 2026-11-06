/**
 * Relationships of a table (T066): every foreign key where the table is child or parent, each
 * editable, plus an "Add relationship" button that opens the same form as `R` (FR-090).
 */
import { Plus } from "lucide-react";
import { useEditor } from "@/app/store";
import { uiStore } from "@/app/ui";
import type { Table } from "@/domain/model";
import { ForeignKeyProperties } from "./ForeignKeyProperties";
import { SectionHeading } from "./fields";

export function RelationshipsSection({ table }: { table: Table }) {
  const foreignKeys = useEditor((s) => s.model.schema.foreignKeys);
  const related = foreignKeys.filter(
    (fk) => fk.childTableId === table.id || fk.parentTableId === table.id,
  );

  return (
    <section aria-labelledby="rel-heading" className="flex flex-col gap-2">
      <SectionHeading id="rel-heading">Relationships</SectionHeading>
      {related.length === 0 ? (
        <p className="text-xs text-muted-foreground">No relationships.</p>
      ) : null}
      {related.map((fk) => (
        <ForeignKeyProperties key={fk.id} fk={fk} />
      ))}
      <button
        type="button"
        onClick={() => uiStore.getState().openRelationship({ childTableId: table.id })}
        className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-input px-3 text-sm font-medium text-ink hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <Plus aria-hidden="true" className="size-4" />
        Add relationship
      </button>
    </section>
  );
}
