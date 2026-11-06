/**
 * Canvas zoom and fit controls plus a minimap (T090, FR-060). Every control is a labelled button
 * with a keyboard shortcut (ui-commands.md); the minimap is a non-interactive overview.
 */
import { Maximize, Minus, Plus, ScanSearch } from "lucide-react";
import type { ReactNode } from "react";
import { MiniMap, Panel } from "@xyflow/react";
import { getCanvasController } from "@/app/canvasController";

function ControlButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={[
        "inline-flex size-8 items-center justify-center rounded-md bg-surface text-ink",
        "hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

export function CanvasControls() {
  const run = (action: (c: NonNullable<ReturnType<typeof getCanvasController>>) => void) => () => {
    const controller = getCanvasController();
    if (controller) action(controller);
  };
  return (
    <>
      <Panel
        position="bottom-left"
        className="flex flex-col gap-1 rounded-md border border-border bg-surface p-1 shadow-sm"
      >
        <ControlButton label="Zoom in" onClick={run((c) => c.zoomIn())}>
          <Plus aria-hidden="true" className="size-4" />
        </ControlButton>
        <ControlButton label="Zoom out" onClick={run((c) => c.zoomOut())}>
          <Minus aria-hidden="true" className="size-4" />
        </ControlButton>
        <ControlButton label="Reset zoom to 100%" onClick={run((c) => c.zoomReset())}>
          <ScanSearch aria-hidden="true" className="size-4" />
        </ControlButton>
        <ControlButton label="Fit view" onClick={run((c) => c.fitView())}>
          <Maximize aria-hidden="true" className="size-4" />
        </ControlButton>
      </Panel>
      <MiniMap
        position="bottom-right"
        pannable={false}
        zoomable={false}
        nodeClassName="sf-minimap-node"
        nodeBorderRadius={4}
        className="rounded-md border border-border"
      />
    </>
  );
}
