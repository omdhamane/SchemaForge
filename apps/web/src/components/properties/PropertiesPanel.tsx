/**
 * Right Properties panel (T031, FR-001). Shows the editor for the selected table (T051, T052);
 * T066 adds the relationship editor.
 */
import { useEditor } from "@/app/store";
import { findTable } from "@/domain/model";
import { TableProperties } from "./TableProperties";

export function PropertiesPanel() {
  const selection = useEditor((s) => s.selection);
  const model = useEditor((s) => s.model);
  const table = selection?.kind === "table" ? findTable(model, selection.id) : undefined;

  return (
    <aside
      data-region="properties"
      tabIndex={-1}
      aria-labelledby="properties-heading"
      className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-l border-border bg-surface p-4 focus:outline-none"
    >
      <h2
        id="properties-heading"
        className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
      >
        Properties
      </h2>
      {table ? (
        <TableProperties key={table.id} table={table} />
      ) : (
        <p className="text-sm text-muted-foreground">
          Select a table on the canvas to edit its properties.
        </p>
      )}
    </aside>
  );
}
