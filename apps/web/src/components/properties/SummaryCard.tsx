/**
 * The summary at the top of the properties panel (feature 006, T050; FR-027, contracts/layout.md
 * §3): for a table, its name, column count, primary key, relationship count and the schema status;
 * with nothing selected, the model's tables, relationships and status.
 */
import { useEditor } from "@/app/store";
import type { Table } from "@/domain/model";
import { summarize } from "@/domain/validation/engine";

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className="text-body-sm text-muted-foreground">{term}</dt>
      <dd className="min-w-0 truncate text-right text-body-sm font-medium text-ink">{children}</dd>
    </div>
  );
}

export function SummaryCard({ table }: { table?: Table }) {
  const model = useEditor((s) => s.model);
  const issues = useEditor((s) => s.issues);
  const status = summarize(issues).label;
  const foreignKeys = model.schema.foreignKeys;

  if (!table) {
    return (
      <section
        aria-label="Schema summary"
        className="rounded-card border border-card-border bg-surface p-4 shadow-card"
      >
        <dl className="divide-y divide-sf-divider">
          <Row term="Tables">{model.schema.tables.length}</Row>
          <Row term="Relationships">{foreignKeys.length}</Row>
          <Row term="Schema status">{status}</Row>
        </dl>
      </section>
    );
  }

  const pkNames =
    table.primaryKey?.columnIds
      .map((id) => table.columns.find((c) => c.id === id)?.name || "(unnamed)")
      .join(", ") ?? "None";
  const relationships = foreignKeys.filter(
    (fk) => fk.childTableId === table.id || fk.parentTableId === table.id,
  ).length;
  return (
    <section
      aria-label="Table summary"
      className="rounded-card border border-card-border bg-surface p-4 shadow-card"
    >
      <dl className="divide-y divide-sf-divider">
        <Row term="Selected table">{table.name || "(unnamed)"}</Row>
        <Row term="Columns">{table.columns.length}</Row>
        <Row term="Primary key">{pkNames}</Row>
        <Row term="Relationships">{relationships}</Row>
        <Row term="Schema status">{status}</Row>
      </dl>
    </section>
  );
}
