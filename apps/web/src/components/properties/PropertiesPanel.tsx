/**
 * Right Properties panel (T031, FR-001). Phase 2 shows the empty state and the current
 * selection; T051/T052/T066 add the table, column, key, index, and relationship editors.
 */
import { useEditor } from "@/app/store";
import { findTable } from "@/domain/model";

export function PropertiesPanel() {
  const selection = useEditor((s) => s.selection);
  const model = useEditor((s) => s.model);
  const table = selection?.kind === "table" ? findTable(model, selection.id) : undefined;

  return (
    <aside
      data-region="properties"
      tabIndex={-1}
      aria-labelledby="properties-heading"
      className="flex w-80 shrink-0 flex-col gap-3 border-l border-border bg-surface p-4 focus:outline-none"
    >
      <h2
        id="properties-heading"
        className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
      >
        Properties
      </h2>
      {table ? (
        <p className="text-sm text-ink">
          Table <span className="font-semibold">{table.name || "(unnamed)"}</span>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Select a table on the canvas to edit its properties.
        </p>
      )}
    </aside>
  );
}
