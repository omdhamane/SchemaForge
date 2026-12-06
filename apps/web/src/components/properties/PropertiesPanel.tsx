/**
 * Right Properties panel (T031, FR-001). Shows the editor for the selected table (T051, T052);
 * T066 adds the relationship editor.
 */
import { useEffect } from "react";
import { useStore } from "zustand";
import { sectionsStore } from "@/app/propertiesSections";
import { sidePanelsStore } from "@/app/sidePanels";
import { appSession } from "@/app/session/sessionStore";
import { useEditor } from "@/app/store";
import { findForeignKey } from "@/domain/model";
import { findOwningTable } from "@/domain/validation/targetPath";
import { ForeignKeyProperties } from "./ForeignKeyProperties";
import { SummaryCard } from "./SummaryCard";
import { TableProperties } from "./TableProperties";
import { PanelToggle, useSidePanelCollapsed } from "@/components/shell/PanelToggle";

export function PropertiesPanel() {
  const selection = useEditor((s) => s.selection);
  const model = useEditor((s) => s.model);
  // Columns, keys, and indexes are edited inside their table's properties.
  const table =
    selection && selection.kind !== "foreignKey"
      ? findOwningTable(model, selection.kind, selection.id)
      : undefined;
  const fk = selection?.kind === "foreignKey" ? findForeignKey(model, selection.id) : undefined;
  // The open and closed sections are kept per user (feature 006, FR-028).
  const userId = useStore(appSession, (s) => s.user?.id ?? null);
  useEffect(() => sectionsStore.getState().load(userId), [userId]);
  // Both side panels' collapsed state is kept per user too.
  useEffect(() => sidePanelsStore.getState().load(userId), [userId]);
  const collapsed = useSidePanelCollapsed("properties");

  return (
    <aside
      data-region="properties"
      data-collapsed={collapsed ? "" : undefined}
      tabIndex={-1}
      aria-labelledby="properties-heading"
      className={[
        "flex shrink-0 flex-col gap-3 border-l border-border bg-surface focus:outline-none",
        collapsed ? "w-12 items-center px-2 py-3" : "w-properties overflow-y-auto p-4",
      ].join(" ")}
    >
      <div className="flex items-center gap-2">
        <PanelToggle
          panel="properties"
          side="right"
          label="Properties"
          controls="properties-content"
        />
        <h2
          id="properties-heading"
          className={[
            "min-w-0 flex-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase",
            collapsed ? "sr-only" : "",
          ].join(" ")}
        >
          Properties
        </h2>
      </div>
      <div id="properties-content" hidden={collapsed} className="flex flex-col gap-3">
        <PropertiesContent table={table} fk={fk} />
      </div>
    </aside>
  );
}

function PropertiesContent({
  table,
  fk,
}: {
  table: ReturnType<typeof findOwningTable>;
  fk: ReturnType<typeof findForeignKey>;
}) {
  return (
    <>
      {table ? (
        <>
          <SummaryCard table={table} />
          <TableProperties key={table.id} table={table} />
        </>
      ) : fk ? (
        <section aria-labelledby="fk-heading" className="flex flex-col gap-2">
          <h3 id="fk-heading" className="text-sm font-semibold text-ink">
            Relationship
          </h3>
          <ForeignKeyProperties fk={fk} />
        </section>
      ) : (
        <>
          <SummaryCard />
          <p className="text-sm text-muted-foreground">
            Select a table on the canvas to edit its properties.
          </p>
        </>
      )}
    </>
  );
}
