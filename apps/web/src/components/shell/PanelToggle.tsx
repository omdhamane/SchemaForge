/**
 * Collapse / expand button of an editor side panel (Modeling Tools, Properties). The button keeps
 * its place and focus when pressed, so a keyboard user can press it again to undo.
 */
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useStore } from "zustand";
import type { SidePanelId } from "@/app/dashboard/preferences";
import { sidePanelsStore } from "@/app/sidePanels";

export function useSidePanelCollapsed(id: SidePanelId): boolean {
  return useStore(sidePanelsStore, (s) => s.collapsed.has(id));
}

export function PanelToggle({
  panel,
  side,
  label,
  controls,
}: {
  panel: SidePanelId;
  /** The side of the window the panel is on: the icon points the way the panel moves. */
  side: "left" | "right";
  /** Panel name, e.g. "Modeling Tools". */
  label: string;
  /** ID of the panel content that is hidden while collapsed. */
  controls: string;
}) {
  const collapsed = useSidePanelCollapsed(panel);
  const Icon =
    side === "left"
      ? collapsed
        ? PanelLeftOpen
        : PanelLeftClose
      : collapsed
        ? PanelRightOpen
        : PanelRightClose;
  const action = `${collapsed ? "Expand" : "Collapse"} ${label}`;
  return (
    <button
      type="button"
      aria-label={action}
      aria-expanded={!collapsed}
      aria-controls={controls}
      title={action}
      data-panel-toggle={panel}
      onClick={() => sidePanelsStore.getState().toggle(panel)}
      className={[
        "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground",
        "hover:bg-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring",
      ].join(" ")}
    >
      <Icon aria-hidden="true" className="size-4" />
    </button>
  );
}
