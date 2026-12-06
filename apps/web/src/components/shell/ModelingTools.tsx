/**
 * Left Modeling Tools rail (T031, FR-001; feature 006 T049, FR-025, contracts/layout.md §3):
 * card-style buttons with an icon and a label: Add Table, Add Column, Create Relation, Search
 * Nodes, Auto Layout. Each runs a registered command and is disabled while it can't run (or until
 * it is registered). Below 1024 px only the icons show; the label stays the accessible name.
 * Feature 009 (FR-010): a toggle collapses the panel to a narrow strip; the state is kept per user.
 */
import { Columns3, Network, Search, Table2, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { commandRegistry, type CommandId } from "@/app/commands";
import { ariaKeyShortcuts, detectPlatform, formatShortcut } from "@/app/shortcuts";
import { useEditor } from "@/app/store";
import { IconTile } from "@/components/common/IconTile";
import { PanelToggle, usePanelCollapsed } from "./PanelToggle";

const CONTENT_ID = "modeling-tools-content";

const TOOLS: Array<{ command: CommandId; label: string; icon: ReactNode }> = [
  { command: "table.create", label: "Add Table", icon: <Table2 /> },
  { command: "column.add", label: "Add Column", icon: <Columns3 /> },
  { command: "fk.create", label: "Create Relation", icon: <Network /> },
  { command: "nodes.search", label: "Search Nodes", icon: <Search /> },
  { command: "layout.auto", label: "Auto Layout", icon: <Workflow /> },
];

export function ModelingTools() {
  const platform = detectPlatform();
  // Re-render on model and selection changes so "enabled" follows them.
  useEditor((s) => s.model);
  useEditor((s) => s.selection);
  const collapsed = usePanelCollapsed("modelingTools");
  return (
    <aside
      data-region="modeling-tools"
      data-panel-id="modelingTools"
      data-collapsed={collapsed ? "" : undefined}
      tabIndex={-1}
      aria-labelledby="modeling-tools-heading"
      className={[
        "flex shrink-0 flex-col gap-3 border-r border-sf-divider bg-surface focus:outline-none",
        collapsed ? "w-10 items-center px-1 py-3" : "w-16 p-3 lg:w-tool-rail",
      ].join(" ")}
    >
      <div className="flex items-center justify-between gap-1">
        <h2
          id="modeling-tools-heading"
          className={[
            "text-caption font-semibold tracking-wide text-muted-foreground uppercase",
            collapsed ? "sr-only" : "sr-only lg:not-sr-only",
          ].join(" ")}
        >
          Modeling Tools
        </h2>
        <PanelToggle
          panel="modelingTools"
          label="Modeling Tools"
          side="left"
          controls={CONTENT_ID}
        />
      </div>
      <ul id={CONTENT_ID} hidden={collapsed} className="flex flex-col gap-2">
        {TOOLS.map(({ command, label, icon }) => {
          const descriptor = commandRegistry.get(command);
          const shortcut = descriptor?.shortcuts[0];
          // Adding a column needs a table; it stays available as a target for focus, though.
          const enabled =
            descriptor !== undefined &&
            (command !== "column.add" || descriptor.isEnabled?.() !== false);
          return (
            <li key={command}>
              <button
                type="button"
                disabled={!enabled}
                aria-label={label}
                aria-keyshortcuts={ariaKeyShortcuts(descriptor?.shortcuts ?? [], platform)}
                title={shortcut ? `${label} (${formatShortcut(shortcut, platform)})` : label}
                onClick={() => commandRegistry.run(command)}
                className={[
                  "flex w-full items-center gap-3 rounded-card border border-card-border bg-surface p-2 text-left text-body-sm font-medium text-ink",
                  "hover:border-sf-input-border hover:bg-muted",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                  "disabled:cursor-not-allowed disabled:text-muted-foreground disabled:hover:bg-surface",
                ].join(" ")}
              >
                <IconTile icon={icon} />
                <span className="hidden lg:inline">{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
