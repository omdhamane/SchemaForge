/**
 * Collapse / expand button of a side panel (feature 009, FR-010, contracts/ui.md). The same
 * element is rendered in both states, so keyboard focus stays on it when the panel collapses.
 */
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useStore } from "zustand";
import { panelsStore, type PanelId, type PanelsStore } from "@/app/panels";

export function usePanelCollapsed(id: PanelId, store: PanelsStore = panelsStore): boolean {
  return useStore(store, (s) => s.collapsed[id] === true);
}

export function PanelToggle({
  panel,
  label,
  side,
  controls,
  store = panelsStore,
}: {
  panel: PanelId;
  /** The panel's name, e.g. "Modeling Tools". */
  label: string;
  /** The panel's side of the canvas: sets the chevron direction. */
  side: "left" | "right";
  /** ID of the panel content the button shows or hides. */
  controls: string;
  store?: PanelsStore;
}) {
  const collapsed = usePanelCollapsed(panel, store);
  const Icon =
    side === "left"
      ? collapsed
        ? PanelLeftOpen
        : PanelLeftClose
      : collapsed
        ? PanelRightOpen
        : PanelRightClose;
  const name = `${collapsed ? "Expand" : "Collapse"} ${label}`;
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      aria-expanded={!collapsed}
      aria-controls={controls}
      data-panel-toggle={panel}
      onClick={() => store.getState().setCollapsed(panel, !collapsed)}
      className={[
        "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground",
        "hover:bg-muted hover:text-ink",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring",
      ].join(" ")}
    >
      <Icon aria-hidden="true" className="size-4" />
    </button>
  );
}
