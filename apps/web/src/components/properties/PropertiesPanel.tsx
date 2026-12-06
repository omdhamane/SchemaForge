/**
 * Right Properties panel (T031, FR-001). Shows the editor for the selected table (T051, T052);
 * T066 adds the relationship editor. Feature 009 (FR-010): a toggle collapses the panel to a
 * narrow strip; the content stays mounted (hidden), so commands can still expand and focus it.
 */
import { useEffect } from "react";
import { useStore } from "zustand";
import { panelsStore } from "@/app/panels";
import { sectionsStore } from "@/app/propertiesSections";
import { PanelToggle, usePanelCollapsed } from "@/components/shell/PanelToggle";
import { appSession } from "@/app/session/sessionStore";
import { useEditor } from "@/app/store";
import { findForeignKey } from "@/domain/model";
import { findOwningTable } from "@/domain/validation/targetPath";
import { ForeignKeyProperties } from "./ForeignKeyProperties";
import { SummaryCard } from "./SummaryCard";
import { TableProperties } from "./TableProperties";

const CONTENT_ID = "properties-content";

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
  useEffect(() => panelsStore.getState().load(userId), [userId]);
  const collapsed = usePanelCollapsed("properties");

  return (
    <aside
      data-region="properties"
      data-panel-id="properties"
      data-collapsed={collapsed ? "" : undefined}
      tabIndex={-1}
      aria-labelledby="properties-heading"
      className={[
        "flex shrink-0 flex-col gap-3 overflow-y-auto border-l border-border bg-surface focus:outline-none",
        collapsed ? "w-10 items-center px-1 py-3" : "w-properties p-4",
      ].join(" ")}
    >
      <div className="flex items-center justify-between gap-1">
        <h2
          id="properties-heading"
          className={[
            "text-xs font-semibold tracking-wide text-muted-foreground uppercase",
            collapsed ? "sr-only" : "",
          ].join(" ")}
        >
          Properties
        </h2>
        <PanelToggle panel="properties" label="Properties" side="right" controls={CONTENT_ID} />
      </div>
      <div id={CONTENT_ID} hidden={collapsed} className="flex flex-col gap-3">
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
      </div>
    </aside>
  );
}
